"""Walk-forward forecasting: refit on the first day of each month, window ending at D-2."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import numpy as np
import polars as pl

from gridtrader.models import QUANTILES, lgbm

TRAIN_FROM = date(2024, 11, 14)


def month_blocks(days: list[date]) -> list[tuple[date, list[date]]]:
    """(refit day, days it serves) for each calendar month present in `days`."""
    blocks: dict[tuple[int, int], list[date]] = {}
    for day in days:
        blocks.setdefault((day.year, day.month), []).append(day)
    return [(date(year, month, 1), members) for (year, month), members in sorted(blocks.items())]


def training_rows(table: pl.DataFrame, refit_day: date) -> pl.DataFrame:
    end = refit_day - timedelta(days=2)
    return table.filter((pl.col("delivery_day") >= TRAIN_FROM) & (pl.col("delivery_day") <= end))


def walk_forward_lgbm(
    table: pl.DataFrame, days: list[date], config: dict[str, Any]
) -> tuple[np.ndarray, int]:
    """Out-of-sample quantiles for the rows of `days` (other rows stay NaN) and crossing count."""
    out = np.full((table.height, len(QUANTILES)), np.nan)
    day_of = table["delivery_day"].to_numpy()
    crossed = 0
    for refit_day, members in month_blocks(days):
        model, _ = lgbm.train(training_rows(table, refit_day), config["features"],
                              config["params"], config["target"], config["rounds"])
        rows = np.isin(day_of, np.array(members, dtype="datetime64[D]"))
        out[rows], count = model.predict(table.filter(pl.Series(rows)))
        crossed += count
    return out, crossed
