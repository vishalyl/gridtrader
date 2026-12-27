"""Reads the precomputed files the API serves. No forecasting model runs per request."""
from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import polars as pl
import yaml

from gridtrader.data import clock
from gridtrader.live import ledger
from gridtrader.models import QUANTILE_NAMES
from gridtrader.paths import BACKTEST, CLEAN, CONFIGS, LIVE, REPORTS

WIND_COLUMNS = [f"wind_{p}" for p in ("dogger", "anglia", "moray", "irish", "scotland", "london")]


def iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def rounded(values: np.ndarray) -> list[float | None]:
    return [round(float(v), 2) if np.isfinite(v) else None for v in values]


def quantile_block(q: np.ndarray) -> dict[str, list[float]]:
    return {n: [round(float(v), 2) for v in q[:, i]] for i, n in enumerate(QUANTILE_NAMES)}


@dataclass
class DayData:
    day: date
    actual: np.ndarray
    forecasts: dict[str, np.ndarray]
    wind: np.ndarray
    solar: np.ndarray
    p_d1: np.ndarray
    asof: dict[str, str]
    split: str

    @property
    def hours(self) -> list[datetime]:
        return clock.delivery_hours(self.day)


class AppData:
    """Hourly table and backtest forecasts, plus live records, reloaded when files change."""

    def __init__(self, clean: Path = CLEAN, backtest: Path = BACKTEST, reports: Path = REPORTS,
                 live: Path = LIVE) -> None:
        self.paths = {"hourly": clean / "hourly.parquet",
                      "forecasts": backtest / "forecasts.parquet"}
        self.reports, self.live = reports, live
        self.splits = yaml.safe_load((CONFIGS / "splits.yaml").read_text(encoding="utf-8"))
        self._stamp: tuple[float, ...] = ()
        self._days: dict[date, DayData] = {}

    def split_of(self, day: date) -> str:
        for name in ("train", "validation", "test"):
            first, last = (date.fromisoformat(d) for d in self.splits[name])
            if first <= day <= last:
                return name
        return "live" if day >= date.fromisoformat(self.splits["live_from"]) else "test"

    def missing(self) -> list[str]:
        out = [name for name, path in self.paths.items() if not path.exists()]
        if not (self.reports / "results.json").exists():
            out.append("results")
        if not (self.reports / "drift.json").exists():
            out.append("drift")
        return out

    def records(self) -> list[dict[str, Any]]:
        chain_ok = not ledger.verify(self.live)
        out = []
        for entry in ledger.entries(self.live):
            path = self.live / entry["file"]
            if path.exists():
                record = json.loads(path.read_bytes())
                out.append({**record, "sha256": entry["sha256"], "chain_ok": chain_ok})
        return out

    def score(self, record: dict[str, Any]) -> dict[str, Any] | None:
        path = self.live / "scores" / f"{record['delivery_day']}.json"
        if not path.exists():
            return None
        body = json.loads(path.read_text(encoding="utf-8"))
        return body if body["record_sha256"] == record["sha256"] else None

    def days(self) -> dict[date, DayData]:
        stamp = tuple(p.stat().st_mtime if p.exists() else 0.0 for p in self.paths.values())
        ledger_path = self.live / "ledger.jsonl"
        scores = tuple(sorted(p.stat().st_mtime for p in (self.live / "scores").glob("*.json")))
        stamp += (ledger_path.stat().st_mtime if ledger_path.exists() else 0.0, *scores)
        if stamp != self._stamp:
            self._days = self._load()
            self._stamp = stamp
        return self._days

    def _load(self) -> dict[date, DayData]:
        days: dict[date, DayData] = {}
        if self.paths["hourly"].exists():
            table = pl.read_parquet(self.paths["hourly"]).sort("ts_utc")
            for (day,), frame in table.partition_by("delivery_day", as_dict=True,
                                                    maintain_order=True).items():
                wind = frame.select(WIND_COLUMNS).to_numpy().mean(axis=1)
                asof = {}
                for group in ("price", "weather", "embedded", "demand"):
                    value = frame[f"asof_{group}"][0]
                    if value is not None:
                        asof[group] = iso(value)
                days[day] = DayData(
                    day, frame["price"].to_numpy().astype(float), {}, wind,
                    frame["emb_solar"].to_numpy(), frame["p_d1"].to_numpy(), asof,
                    self.split_of(day))
        if self.paths["forecasts"].exists():
            forecasts = pl.read_parquet(self.paths["forecasts"]).sort("ts_utc")
            for (day, model), frame in forecasts.partition_by(
                    "delivery_day", "model", as_dict=True, maintain_order=True).items():
                q = frame.select(QUANTILE_NAMES).to_numpy().astype(float)
                if day in days and len(q) == len(days[day].actual) and np.isfinite(q).all():
                    days[day].forecasts[model] = q
        self._add_live(days)
        return days

    def _add_live(self, days: dict[date, DayData]) -> None:
        """Days from 25 Dec come from the last record written before their gate."""
        for record in self.records():
            day = date.fromisoformat(record["delivery_day"])
            if not record["created_utc"] < record["gate_utc"]:
                continue
            size = len(record["hours"])
            previous = days.get(day - timedelta(days=1))
            if day not in days:
                blank = np.full(size, np.nan)
                p_d1 = blank if previous is None else np.resize(previous.actual, size)
                days[day] = DayData(day, blank.copy(), {}, blank.copy(), blank.copy(), p_d1,
                                    {}, "live")
            target = days[day]
            target.split = "live"
            target.asof = {k: v for k, v in record["asof"].items() if v}
            target.forecasts = {
                model: np.array([block[n] for n in QUANTILE_NAMES], dtype=float).T
                for model, block in record["forecasts"].items()
                if all(v is not None for n in QUANTILE_NAMES for v in block[n])
            }
            score = self.score(record)
            if score:
                target.actual = np.array(score["actual"], dtype=float)

    def champion(self) -> str:
        path = self.reports / "results.json"
        if path.exists():
            return str(json.loads(path.read_text(encoding="utf-8"))["champion"])
        return "lgbm"

    def best_model(self, data: DayData) -> str | None:
        for name in (self.champion(), "lgbm", "naive_mix", "naive_d1"):
            if name in data.forecasts:
                return name
        return next(iter(data.forecasts), None)
