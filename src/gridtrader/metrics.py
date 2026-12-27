"""Forecast metrics. MAPE is left out on purpose: prices reach zero and below."""
from __future__ import annotations

import math

import numpy as np

from gridtrader.models import MEDIAN, QUANTILES


def mae(y: np.ndarray, f: np.ndarray) -> float:
    return float(np.mean(np.abs(np.asarray(y, float) - np.asarray(f, float))))


def rmse(y: np.ndarray, f: np.ndarray) -> float:
    return float(np.sqrt(np.mean((np.asarray(y, float) - np.asarray(f, float)) ** 2)))


def rmae(y: np.ndarray, f: np.ndarray, naive: np.ndarray) -> float:
    """MAE divided by the MAE of the same-hour-yesterday forecast on the same hours."""
    return mae(y, f) / mae(y, naive)


def pinball(y: np.ndarray, f: np.ndarray, alpha: float) -> float:
    diff = np.asarray(y, float) - np.asarray(f, float)
    return float(np.mean(np.maximum(alpha * diff, (alpha - 1) * diff)))


def mean_pinball(y: np.ndarray, quantiles: np.ndarray) -> float:
    return float(np.mean([pinball(y, quantiles[:, i], a) for i, a in enumerate(QUANTILES)]))


def coverage(y: np.ndarray, lower: np.ndarray, upper: np.ndarray) -> float:
    return float(np.mean((y >= lower) & (y <= upper)))


def width(lower: np.ndarray, upper: np.ndarray) -> float:
    return float(np.mean(upper - lower))


def winkler(y: np.ndarray, lower: np.ndarray, upper: np.ndarray, alpha: float) -> float:
    miss = np.maximum(lower - y, 0.0) + np.maximum(y - upper, 0.0)
    return float(np.mean((upper - lower) + 2 / alpha * miss))


def bootstrap_ci(daily: np.ndarray, weights: np.ndarray, draws: int = 2000,
                 seed: int = 0) -> tuple[float, float]:
    """95% interval of the hour-weighted mean, resampling whole days."""
    rng = np.random.default_rng(seed)
    index = rng.integers(0, len(daily), size=(draws, len(daily)))
    means = (daily[index] * weights[index]).sum(axis=1) / weights[index].sum(axis=1)
    low, high = np.quantile(means, (0.025, 0.975))
    return float(low), float(high)


def diebold_mariano(loss_a: np.ndarray, loss_b: np.ndarray, lags: int = 7) -> tuple[float, float]:
    """Two-sided test that two daily loss series have the same mean (Newey-West variance)."""
    d = np.asarray(loss_a, float) - np.asarray(loss_b, float)
    n = len(d)
    centred = d - d.mean()
    variance = float(centred @ centred) / n
    for lag in range(1, min(lags, n - 1) + 1):
        variance += 2 * (1 - lag / (lags + 1)) * float(centred[lag:] @ centred[:-lag]) / n
    if variance <= 0:
        return 0.0, 1.0
    statistic = float(d.mean() / math.sqrt(variance / n))
    return statistic, float(math.erfc(abs(statistic) / math.sqrt(2)))


def summary(y: np.ndarray, quantiles: np.ndarray, naive: np.ndarray) -> dict[str, float]:
    median = quantiles[:, MEDIAN]
    out = {"mae": mae(y, median), "rmse": rmse(y, median), "rmae": rmae(y, median, naive),
           "pinball": mean_pinball(y, quantiles)}
    for level, low, high in ((50, 2, 4), (80, 1, 5), (90, 0, 6)):
        out[f"coverage{level}"] = coverage(y, quantiles[:, low], quantiles[:, high])
        out[f"width{level}"] = width(quantiles[:, low], quantiles[:, high])
        out[f"winkler{level}"] = winkler(y, quantiles[:, low], quantiles[:, high], 1 - level / 100)
    return out
