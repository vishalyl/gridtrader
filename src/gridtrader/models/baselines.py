"""Naive forecasts with intervals from their own recent residuals (previous 90 days, by hour)."""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import polars as pl

from gridtrader.models import MEDIAN, QUANTILES, sort_quantiles

BASELINES = ("naive_d1", "naive_d7", "naive_mix")
RESIDUAL_DAYS = 90


def point_forecast(frame: pl.DataFrame, name: str) -> np.ndarray:
    d1 = frame["p_d1"].to_numpy()
    d7 = frame["p_d7"].to_numpy()
    if name == "naive_d1":
        return d1
    if name == "naive_d7":
        return d7
    if name == "naive_mix":
        weekday = frame["delivery_day"].dt.weekday().to_numpy()  # Monday = 1
        return np.where(np.isin(weekday, (6, 7, 1)), d7, d1)
    raise KeyError(name)


def predict(table: pl.DataFrame, name: str, days: list[date]) -> np.ndarray:
    """Quantiles (rows of `days`, 7) using only residuals that ended before each day."""
    point = point_forecast(table, name)
    residual = table["price"].to_numpy() - point
    hours = table["hour"].to_numpy().astype(int)
    day_of = table["delivery_day"].to_numpy()
    out = []
    for day in days:
        target = day_of == np.datetime64(day)
        window = (day_of < np.datetime64(day)) & (
            day_of >= np.datetime64(day - timedelta(days=RESIDUAL_DAYS)))
        rows = np.full((int(target.sum()), len(QUANTILES)), np.nan)
        for i, (hour, base) in enumerate(zip(hours[target], point[target], strict=True)):
            pool = residual[window & (hours == hour)]
            pool = pool[np.isfinite(pool)]
            if len(pool) >= 20:
                rows[i] = base + np.quantile(pool, QUANTILES)
            rows[i, MEDIAN] = base  # the headline forecast stays the naive value itself
        out.append(rows)
    return sort_quantiles(np.concatenate(out))[0]
