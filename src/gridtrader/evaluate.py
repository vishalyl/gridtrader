"""Assemble walk-forward forecasts, calibrate them and score them.

Each model writes raw out-of-sample quantiles to data/gridtrader/backtest/raw_<model>.parquet.
Calibration, the blend and every metric are computed here, the same way for all of them.
"""
from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
from typing import cast

import numpy as np
import polars as pl

from gridtrader import battery, calibrate, champion, metrics
from gridtrader.models import MEDIAN, QUANTILE_NAMES, QUANTILES, sort_quantiles
from gridtrader.models.baselines import BASELINES
from gridtrader.paths import BACKTEST

# First day with out-of-sample forecasts: 60 days of residuals before validation starts.
WALK_FROM = date(2026, 1, 1)
KEYS = ("ts_utc", "delivery_day")


def days_between(first: date, last: date) -> list[date]:
    return [first + timedelta(days=i) for i in range((last - first).days + 1)]


def to_frame(table: pl.DataFrame, model: str, q: np.ndarray) -> pl.DataFrame:
    columns = [pl.Series(n, q[:, i], pl.Float64) for i, n in enumerate(QUANTILE_NAMES)]
    return table.select(KEYS).with_columns(pl.lit(model).alias("model"), *columns)


def save_raw(table: pl.DataFrame, model: str, q: np.ndarray, folder: Path = BACKTEST) -> Path:
    keep = np.isfinite(q[:, MEDIAN])
    path = folder / f"raw_{model}.parquet"
    path.parent.mkdir(parents=True, exist_ok=True)
    to_frame(table.filter(pl.Series(keep)), model, q[keep]).write_parquet(path)
    return path


def aligned(table: pl.DataFrame, path: Path) -> np.ndarray:
    """A model's quantiles on the rows of the hourly table (NaN where it has none)."""
    joined = table.select("ts_utc").join(pl.read_parquet(path), on="ts_utc", how="left",
                                         maintain_order="left")
    return joined.select(QUANTILE_NAMES).to_numpy().astype(float)


def calibrated(table: pl.DataFrame, q: np.ndarray, days: list[date]) -> np.ndarray:
    return calibrate.calibrate_days(
        q, table["price"].to_numpy().astype(float), table["delivery_day"].to_numpy(),
        table["hour"].to_numpy(), days)


def assemble(table: pl.DataFrame, folder: Path = BACKTEST,
             blend: bool = True) -> dict[str, dict[str, np.ndarray]]:
    """{model: {"raw": q, "cal": q}} on the table's rows."""
    days = sorted(set(table.filter(pl.col("delivery_day") >= date(2026, 3, 1))
                      ["delivery_day"].to_list()))
    out: dict[str, dict[str, np.ndarray]] = {}
    for path in sorted(folder.glob("raw_*.parquet")):
        model = path.stem.removeprefix("raw_")
        raw = aligned(table, path)
        cal = raw if model in BASELINES else calibrated(table, raw, days)
        out[model] = {"raw": raw, "cal": cal}
    if blend and "lgbm" in out and "keras" in out:
        mean = sort_quantiles((out["lgbm"]["cal"] + out["keras"]["cal"]) / 2)[0]
        out["blend"] = {"raw": sort_quantiles((out["lgbm"]["raw"] + out["keras"]["raw"]) / 2)[0],
                        "cal": mean}
    return out


def period_rows(table: pl.DataFrame, models: dict, first: date, last: date) -> np.ndarray:
    """Hours of the period on which every model and the price are known (same hours for all)."""
    day = table["delivery_day"].to_numpy()
    rows = (day >= np.datetime64(first)) & (day <= np.datetime64(last))
    rows &= np.isfinite(table["price"].to_numpy())
    for block in models.values():
        rows &= np.isfinite(block["cal"]).all(axis=1)
    return rows


def money(prices: np.ndarray, median: np.ndarray, day: np.ndarray,
          cell: battery.Battery) -> tuple[np.ndarray, np.ndarray]:
    """Daily simulated profit of planning on `median` and of perfect foresight."""
    mine, best = [], []
    for value in np.unique(day):
        rows = day == value
        plan = battery.optimise(median[rows], cell)
        mine.append(battery.profit(np.array(plan["charge_mw"]), np.array(plan["discharge_mw"]),
                                   prices[rows], cell))
        best.append(cast(float, battery.optimise(prices[rows], cell)["expected_profit_gbp"]))
    return np.array(mine), np.array(best)


def evaluate(table: pl.DataFrame, models: dict, first: date, last: date, run_id: str) -> dict:
    rows = period_rows(table, models, first, last)
    y = table["price"].to_numpy().astype(float)[rows]
    day = table["delivery_day"].to_numpy()[rows]
    hour = table["hour"].to_numpy().astype(int)[rows]
    naive = models["naive_d1"]["cal"][rows, MEDIAN]
    days = np.unique(day)
    counts = np.array([(day == d).sum() for d in days], float)

    def daily(errors: np.ndarray) -> np.ndarray:
        return np.array([errors[day == d].mean() for d in days])

    naive_daily = daily(np.abs(y - naive))
    cell = battery.load_battery()
    out_rows, monthly, by_hour = [], [], []
    month = day.astype("datetime64[M]")
    for name, block in models.items():
        q, raw = block["cal"][rows], block["raw"][rows]
        stats = metrics.summary(y, q, naive)
        errors = daily(np.abs(y - q[:, MEDIAN]))
        mine, best = money(y, q[:, MEDIAN], day, cell)
        dm = None if name == "naive_d1" else metrics.diebold_mariano(errors, naive_daily)[1]
        out_rows.append({
            "model": name,
            **{k: stats[k] for k in ("mae", "rmse", "rmae", "pinball", "coverage50", "coverage80",
                                     "coverage90", "width80", "winkler80")},
            "mae_ci": list(metrics.bootstrap_ci(errors, counts)), "dm_p": dm,
            "battery_gbp_per_day": float(mine.mean()), "capture": float(mine.sum() / best.sum()),
            "run_id": run_id})
        worst = np.sort(errors)[-max(1, round(0.05 * len(errors))):]
        out_rows[-1]["worst5pct_day_mae"] = float(worst.mean())
        for value in np.unique(month):
            m = month == value
            monthly.append({
                "month": str(value), "model": name, "mae": metrics.mae(y[m], q[m, MEDIAN]),
                "coverage80_raw": metrics.coverage(y[m], raw[m, 1], raw[m, 5]),
                "coverage80_cal": metrics.coverage(y[m], q[m, 1], q[m, 5])})
        for h in range(24):
            by_hour.append({"hour": h, "model": name,
                            "mae": metrics.mae(y[hour == h], q[hour == h, MEDIAN])})
        out_rows[-1]["raw_coverage"] = {
            str(level): metrics.coverage(y, raw[:, low], raw[:, high])
            for level, low, high in ((50, 2, 4), (80, 1, 5), (90, 0, 6))}
    out_rows.sort(key=lambda r: r["mae"])
    return {"period": [str(first), str(last)], "n_days": len(days), "n_hours": int(rows.sum()),
            "rows": out_rows, "monthly": monthly, "by_hour": by_hour}


def simulate_champion(table: pl.DataFrame, models: dict, champion_name: str, first: date,
                      last: date) -> list[dict]:
    """Weekly champion decisions through the period, using only days before each decision.

    A demonstration of the rule: the results table reports every model separately.
    """
    rows = period_rows(table, models, date(2026, 3, 1), last)
    y = table["price"].to_numpy().astype(float)[rows]
    day = table["delivery_day"].to_numpy()[rows]
    days = np.unique(day)
    loss, inside = {}, {}
    for name, block in models.items():
        q = block["cal"][rows]
        alphas = np.array(QUANTILES)
        diff = y[:, None] - q
        hourly = np.maximum(alphas * diff, (alphas - 1) * diff).mean(axis=1)
        loss[name] = np.array([hourly[day == d].mean() for d in days])
        hit = (y >= q[:, 1]) & (y <= q[:, 5])
        inside[name] = np.array([hit[day == d].mean() for d in days])
    current, log = champion_name, []
    for when in days_between(first, last)[::7]:
        past = days < np.datetime64(when)
        others = [n for n in models if n != current and n not in BASELINES]
        if not others or past.sum() < champion.WINDOW:
            continue
        challenger = min(others, key=lambda n: loss[n][past][-champion.WINDOW:].mean())
        verdict = champion.decide(loss[current][past], loss[challenger][past],
                                  float(inside[challenger][past][-champion.WINDOW:].mean()))
        log.append({"day": str(when), "champion": current, "challenger": challenger,
                    "switched": verdict.switched, "reason": verdict.reason})
        if verdict.switched:
            current = challenger
    return log
