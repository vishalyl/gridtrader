"""Forecasting models. All of them produce the same seven quantiles."""
import numpy as np

QUANTILES: tuple[float, ...] = (0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95)
QUANTILE_NAMES: tuple[str, ...] = ("q05", "q10", "q25", "q50", "q75", "q90", "q95")
MEDIAN = 3


def sort_quantiles(values: np.ndarray) -> tuple[np.ndarray, int]:
    """Sort each row and report how many rows had crossed quantiles."""
    crossed = int(np.sum(np.any(np.diff(values, axis=1) < 0, axis=1)))
    return np.sort(values, axis=1), crossed
