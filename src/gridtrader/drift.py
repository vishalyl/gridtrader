"""Drift checks: feature PSI, rolling error and rolling interval coverage."""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import polars as pl

PSI_WARN, PSI_ALARM = 0.1, 0.25
MAE_ALARM_RATIO = 1.5
COVERAGE_BAND = (0.70, 0.90)


def psi(reference: np.ndarray, recent: np.ndarray, bins: int = 10) -> float:
    """Population stability index over the reference deciles."""
    reference = reference[np.isfinite(reference)]
    recent = recent[np.isfinite(recent)]
    if len(reference) < bins or len(recent) < bins:
        return float("nan")
    edges = np.unique(np.quantile(reference, np.linspace(0, 1, bins + 1)[1:-1]))
    expected = np.bincount(np.searchsorted(edges, reference), minlength=len(edges) + 1)
    actual = np.bincount(np.searchsorted(edges, recent), minlength=len(edges) + 1)
    p = np.maximum(expected / len(reference), 1e-4)
    q = np.maximum(actual / len(recent), 1e-4)
    return float(np.sum((q - p) * np.log(q / p)))


def status_of(value: float) -> str:
    if value >= PSI_ALARM:
        return "alarm"
    return "warn" if value >= PSI_WARN else "ok"


def feature_drift(table: pl.DataFrame, names: list[str], train_end: date, end: date,
                  days: int = 30) -> list[dict]:
    """PSI of the last `days` days against the training period, worst first."""
    train = table.filter(pl.col("delivery_day") <= train_end)
    recent = table.filter(pl.col("delivery_day").is_between(end - timedelta(days - 1), end))
    out = []
    for name in names:
        value = psi(train[name].to_numpy().astype(float), recent[name].to_numpy().astype(float))
        if np.isfinite(value):
            out.append({"name": name, "psi": round(value, 3), "status": status_of(value)})
    return sorted(out, key=lambda r: -r["psi"])


def performance_series(day: np.ndarray, actual: np.ndarray, quantiles: np.ndarray) -> list[dict]:
    """Rolling 14-day MAE of the median and 30-day coverage of the 80% interval."""
    days = np.unique(day)
    errors = np.abs(actual - quantiles[:, 3])
    inside = (actual >= quantiles[:, 1]) & (actual <= quantiles[:, 5])
    out = []
    for value in days[29:]:
        last14 = (day <= value) & (day > value - np.timedelta64(14, "D"))
        last30 = (day <= value) & (day > value - np.timedelta64(30, "D"))
        out.append({"day": str(value), "mae14": round(float(errors[last14].mean()), 2),
                    "coverage30": round(float(inside[last30].mean()), 3)})
    return out


def report(features: list[dict], series: list[dict], validation_mae: float,
           generated_utc: str) -> dict:
    """The body of reports/drift.json, with the days on which the rules would have fired."""
    fired = [{"day": p["day"],
              "rules": [rule for rule, on in (
                  ("mae", p["mae14"] > MAE_ALARM_RATIO * validation_mae),
                  ("coverage", not COVERAGE_BAND[0] <= p["coverage30"] <= COVERAGE_BAND[1])) if on]}
             for p in series]
    fired = [f for f in fired if f["rules"]]
    status = "ok"
    if any(f["status"] != "ok" for f in features):
        status = "warn"
    if series and fired and fired[-1]["day"] == series[-1]["day"]:
        status = "alarm"
    return {"generated_utc": generated_utc, "status": status, "features": features,
            "series": series, "validation_mae": round(validation_mae, 2), "fired": fired}
