"""Chronos-3 zero-shot: no training. One series per delivery day, context ending at D-1.

`cross_learning=False` is essential: otherwise the days in one batch share information, and a
batch holds the contexts of later days.
"""
from __future__ import annotations

from datetime import date
from typing import Any

import numpy as np
import pandas as pd
import polars as pl

from gridtrader.models import QUANTILES, sort_quantiles


def frames(table: pl.DataFrame, days: list[date], context: int, horizon: int,
           covariates: list[str]) -> tuple[pd.DataFrame, pd.DataFrame | None, list[np.ndarray]]:
    """(history, future covariates, table rows of each day), keyed by the UTC timestamp."""
    day_of = table["delivery_day"].to_numpy()
    stamps = table["ts_utc"].dt.replace_time_zone(None).to_numpy()
    price = table["price"].to_numpy().astype(float)
    values = table.select(covariates).to_numpy().astype(float) if covariates else None
    if values is not None:
        values = pd.DataFrame(values).ffill().fillna(0.0).to_numpy()
    history, future, rows = [], [], []
    for day in days:
        index = np.flatnonzero(day_of == np.datetime64(day))
        start = index[0]
        past = slice(max(0, start - context), start)
        block = pd.DataFrame({"item_id": day.isoformat(), "timestamp": stamps[past],
                              "target": pd.Series(price[past]).ffill().to_numpy()})
        if values is not None:
            for i, name in enumerate(covariates):
                block[name] = values[past, i]
            take = np.minimum(np.arange(horizon), len(index) - 1) + start
            ahead = pd.DataFrame({
                "item_id": day.isoformat(),
                "timestamp": stamps[start] + np.arange(horizon) * np.timedelta64(1, "h")})
            for i, name in enumerate(covariates):
                ahead[name] = values[take, i]
            future.append(ahead)
        history.append(block)
        rows.append(index)
    return (pd.concat(history, ignore_index=True),
            pd.concat(future, ignore_index=True) if future else None, rows)


def forecast(pipeline: Any, table: pl.DataFrame, days: list[date], config: dict,
             covariates: list[str]) -> np.ndarray:
    """Quantiles on the table rows of `days` (NaN elsewhere)."""
    horizon = config["horizon_hours"]
    history, future, rows = frames(table, days, config["context_hours"], horizon, covariates)
    result = pipeline.predict_df(
        history, future_df=future, prediction_length=horizon,
        quantile_levels=list(QUANTILES), batch_size=config["batch_size"],
        context_length=config["context_hours"], cross_learning=False, freq="h")
    out = np.full((table.height, len(QUANTILES)), np.nan)
    columns = [str(q) for q in QUANTILES]
    groups = dict(tuple(result.groupby("item_id", sort=False)))
    for day, index in zip(days, rows, strict=True):
        block = groups[day.isoformat()].sort_values("timestamp")[columns].to_numpy()
        out[index] = block[: len(index)]
    finite = np.isfinite(out[:, 0])
    out[finite] = sort_quantiles(out[finite])[0]
    return out
