"""Conformalised quantile regression on the 50%, 80% and 90% intervals.

Score max(lower - y, y - upper); correction = the ceil((n+1)(1-alpha))/n empirical quantile.
Residuals come from the 60 delivery days ending at D-1, pooled into four day parts.
"""
from __future__ import annotations

import math
from datetime import date, timedelta

import numpy as np

from gridtrader.models import MEDIAN

# (lower column, upper column, alpha)
INTERVALS: tuple[tuple[int, int, float], ...] = ((2, 4, 0.5), (1, 5, 0.2), (0, 6, 0.1))
WINDOW_DAYS = 60
MIN_SCORES = 50


def day_part(hour: np.ndarray) -> np.ndarray:
    """0 night (23-06), 1 morning (07-11), 2 afternoon (12-15), 3 evening (16-22); CET hours."""
    hour = np.asarray(hour).astype(int)
    part = np.zeros(hour.shape, dtype=int)
    part[(hour >= 7) & (hour <= 11)] = 1
    part[(hour >= 12) & (hour <= 15)] = 2
    part[(hour >= 16) & (hour <= 22)] = 3
    return part


def correction(lower: np.ndarray, upper: np.ndarray, actual: np.ndarray, alpha: float) -> float:
    """The CQR widening (or narrowing, if negative) for one interval."""
    scores = np.maximum(lower - actual, actual - upper)
    scores = np.sort(scores[np.isfinite(scores)])
    n = len(scores)
    if n == 0:
        return 0.0
    rank = math.ceil((n + 1) * (1 - alpha))
    return float(scores[min(rank, n) - 1])


def apply(quantiles: np.ndarray, corrections: dict[float, float]) -> np.ndarray:
    """Widen each interval, never crossing the median or an inner interval."""
    out = quantiles.copy()
    for low, high, alpha in INTERVALS:
        shift = corrections[alpha]
        out[:, low] = quantiles[:, low] - shift
        out[:, high] = quantiles[:, high] + shift
    median = out[:, MEDIAN : MEDIAN + 1]
    out[:, :MEDIAN] = np.minimum.accumulate(
        np.minimum(out[:, :MEDIAN], median)[:, ::-1], axis=1)[:, ::-1]
    out[:, MEDIAN + 1 :] = np.maximum.accumulate(
        np.maximum(out[:, MEDIAN + 1 :], median), axis=1)
    return out


def calibrate_days(
    quantiles: np.ndarray,
    actual: np.ndarray,
    days: np.ndarray,
    hours: np.ndarray,
    targets: list[date],
) -> np.ndarray:
    """Rolling calibration of the rows of each target day from the days before it.

    `quantiles` must be out-of-sample forecasts. Rows of other days are returned unchanged, and
    so are targets that lack enough earlier residuals.
    """
    out = quantiles.copy()
    parts = day_part(hours)
    for day in targets:
        stamp = np.datetime64(day)
        window = (days < stamp) & (days >= np.datetime64(day - timedelta(days=WINDOW_DAYS)))
        window &= np.isfinite(actual) & np.isfinite(quantiles[:, MEDIAN])
        for part in range(4):
            pool = window & (parts == part)
            rows = (days == stamp) & (parts == part)
            if pool.sum() < MIN_SCORES or not rows.any():
                continue
            corrections = {
                alpha: correction(quantiles[pool, low], quantiles[pool, high], actual[pool], alpha)
                for low, high, alpha in INTERVALS
            }
            out[rows] = apply(quantiles[rows], corrections)
    return out
