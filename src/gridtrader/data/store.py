"""Raw downloads -> tables that carry an issue time -> per-day partitions.

Every value has an `issued` time. Features are built only from values issued by the cut-off.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, cast

import numpy as np
import polars as pl

from gridtrader.adapters.n2ex import N2EXAdapter
from gridtrader.data import clock
from gridtrader.data.openmeteo import POINTS

UTC_TYPE = pl.Datetime("us", "UTC")
WEATHER_VARS = ("wind_speed_100m", "temperature_2m", "shortwave_radiation", "cloud_cover")


def _read(folder: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for path in sorted(folder.glob("*.json")):
        records += json.loads(path.read_text(encoding="utf-8"))
    return records


def _stamp(text: str) -> datetime:
    return datetime.fromisoformat(str(text).replace("Z", "")[:19]).replace(tzinfo=UTC)


def price_frame(prices: pl.DataFrame) -> pl.DataFrame:
    """Add delivery day, CET hour and publication time to (ts_utc, price)."""
    times = prices["ts_utc"].to_list()
    days = [clock.delivery_day(t) for t in times]
    return prices.with_columns(
        pl.Series("delivery_day", days, pl.Date),
        pl.Series("cet_hour", [clock.cet_hour(t) for t in times], pl.Int8),
        pl.Series("issued", [clock.price_published_utc(d) for d in days], UTC_TYPE),
    )


def embedded_frame(records: list[dict[str, Any]]) -> pl.DataFrame:
    rows = [
        (
            _stamp(f"{r['DATE_GMT'][:10]}T{r['TIME_GMT'][:5]}:00"),
            _stamp(r["Forecast_Datetime"]),
            r.get("EMBEDDED_WIND_FORECAST"),
            r.get("EMBEDDED_SOLAR_FORECAST"),
            r.get("EMBEDDED_WIND_CAPACITY"),
            r.get("EMBEDDED_SOLAR_CAPACITY"),
        )
        for r in records
    ]
    schema: dict[str, Any] = {"ts_utc": UTC_TYPE, "issued": UTC_TYPE, "wind": pl.Float32, "solar": pl.Float32,
              "wind_cap": pl.Float32, "solar_cap": pl.Float32}
    return pl.DataFrame(rows, schema=schema, orient="row")


def true_target(text: str, stamp: datetime) -> date | None:
    """The demand archive holds many target dates with day and month swapped.

    A two-day-ahead forecast is stamped about two days before its target, so the reading that
    fits its own timestamp wins; a row that fits neither way is dropped.
    """
    day = datetime.strptime(text[:10].replace("-", ""), "%Y%m%d").date()
    readings = [day]
    if day.day <= 12:
        readings.append(date(day.year, day.day, day.month))
    fits = [d for d in readings if 0 <= (d - stamp.date()).days <= 4]
    return min(fits, key=lambda d: abs((d - stamp.date()).days - 2)) if fits else None


def demand_frame(records: list[dict[str, Any]]) -> pl.DataFrame:
    rows = []
    for r in records:
        stamp = r.get("FORECAST_TIMESTAMP")
        if stamp is None or r.get("FORECASTDEMAND") is None:
            continue
        issued = _stamp(stamp)
        day = true_target(str(r["TARGETDATE"]), issued)
        if day is None:
            continue
        start = f"{int(r['CP_ST_TIME']):04d}"
        minute = min(int(start[:2]) * 60 + int(start[2:]), 1439)
        rows.append((day, minute, float(r["FORECASTDEMAND"]), issued))
    schema: dict[str, Any] = {"target": pl.Date, "minute": pl.Int16, "demand": pl.Float32, "issued": UTC_TYPE}
    return pl.DataFrame(rows, schema=schema, orient="row")


def weather_frame(folder: Path) -> pl.DataFrame:
    """One row per (run, point, hour). The run time is the issue time."""
    frames = []
    for path in sorted(folder.glob("????-??-??.json")):
        run = _stamp(f"{path.stem}T00:00:00")
        payload = json.loads(path.read_text(encoding="utf-8"))
        for index, point in enumerate(payload):
            hourly = point["hourly"]
            hours = len(hourly["time"])
            columns: dict[str, Any] = {
                "ts_utc": pl.Series([_stamp(t) for t in hourly["time"]], dtype=UTC_TYPE),
                "issued": pl.Series([run] * hours, dtype=UTC_TYPE),
                "point": pl.Series([index] * hours, dtype=pl.Int8),
            }
            for name in WEATHER_VARS:
                columns[name] = pl.Series(hourly[name], dtype=pl.Float32, strict=False)
            frames.append(pl.DataFrame(columns))
    if not frames:
        schema: dict[str, Any] = {"ts_utc": UTC_TYPE, "issued": UTC_TYPE, "point": pl.Int8}
        return pl.DataFrame(schema={**schema, **{v: pl.Float32 for v in WEATHER_VARS}})
    return pl.concat(frames)


@dataclass
class Store:
    """The four source tables plus lookups by day."""

    prices: pl.DataFrame
    embedded: pl.DataFrame
    demand: pl.DataFrame
    weather: pl.DataFrame
    price_days: dict[date, pl.DataFrame] = field(init=False, repr=False)
    embedded_days: dict[date, pl.DataFrame] = field(init=False, repr=False)
    demand_days: dict[date, pl.DataFrame] = field(init=False, repr=False)
    weather_runs: dict[date, pl.DataFrame] = field(init=False, repr=False)

    def __post_init__(self) -> None:
        def split(frame: pl.DataFrame, key: pl.Expr) -> dict[date, pl.DataFrame]:
            if frame.is_empty():
                return {}
            keyed = frame.with_columns(key.alias("_key"))
            return {k[0]: v.drop("_key") for k, v in keyed.partition_by("_key", as_dict=True).items()}

        self.price_days = split(self.prices, pl.col("delivery_day"))
        self.embedded_days = split(self.embedded, pl.col("ts_utc").dt.date())
        self.demand_days = split(self.demand, pl.col("target"))
        self.weather_runs = split(self.weather, pl.col("issued").dt.date())

    def actuals(self, day: date) -> np.ndarray:
        """Published prices for one delivery day, NaN where unknown. Never used as a feature."""
        frame = self.price_days.get(day)
        lookup = {} if frame is None else dict(zip(frame["ts_utc"], frame["price"], strict=True))
        return np.array([lookup.get(t, np.nan) for t in clock.delivery_hours(day)], dtype=np.float32)

    def data_through(self) -> datetime:
        return cast(datetime, self.prices["ts_utc"].max()) + timedelta(hours=1)


def load_store(raw: Path) -> Store:
    demand_records = _read(raw / "demand")
    return Store(
        prices=price_frame(N2EXAdapter(raw).prices()),
        embedded=embedded_frame(_read(raw / "embedded")),
        demand=demand_frame(demand_records),
        weather=weather_frame(raw / "weather"),
    )


__all__ = [
    "POINTS",
    "Store",
    "demand_frame",
    "embedded_frame",
    "load_store",
    "price_frame",
    "weather_frame",
]
