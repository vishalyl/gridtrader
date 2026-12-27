"""LightGBM, one booster per quantile, all hours pooled.

The target is the price minus a reference known at the gate (`target` in the config), which
lets trees follow the price level.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import lightgbm as lgb
import numpy as np
import polars as pl

from gridtrader.models import QUANTILE_NAMES, QUANTILES, sort_quantiles
from gridtrader.models.baselines import point_forecast


def reference(frame: pl.DataFrame, target: str) -> np.ndarray:
    """What the model adds to. Falls back to yesterday's price, then to zero."""
    if target == "level":
        return np.zeros(frame.height)
    if target == "mean7":
        ref = frame["mean7"].to_numpy()
    else:
        ref = point_forecast(frame, target)
    d1 = frame["p_d1"].to_numpy()
    ref = np.where(np.isfinite(ref), ref, d1)
    return np.where(np.isfinite(ref), ref, 0.0)


def matrix(frame: pl.DataFrame, names: list[str]) -> np.ndarray:
    return frame.select(names).to_numpy().astype(np.float32)


@dataclass
class LgbmModel:
    names: list[str]
    target: str
    boosters: list[lgb.Booster]

    def predict(self, frame: pl.DataFrame) -> tuple[np.ndarray, int]:
        x = matrix(frame, self.names)
        raw = np.column_stack([b.predict(x, num_threads=1) for b in self.boosters])
        return sort_quantiles(raw + reference(frame, self.target)[:, None])

    def save(self, folder: Path) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        for name, booster in zip(QUANTILE_NAMES, self.boosters, strict=True):
            booster.save_model(folder / f"{name}.txt")


def train(
    frame: pl.DataFrame,
    names: list[str],
    params: dict[str, object],
    target: str,
    rounds: list[int] | int,
    valid: pl.DataFrame | None = None,
) -> tuple[LgbmModel, list[int]]:
    """Fit all quantiles. With `valid`, stop early and return the chosen rounds."""
    frame = frame.filter(pl.col("price").is_finite())
    y = frame["price"].to_numpy() - reference(frame, target)
    data = lgb.Dataset(matrix(frame, names), y, feature_name=names, free_raw_data=False)
    if valid is not None:
        valid = valid.filter(pl.col("price").is_finite())
        holdout = lgb.Dataset(matrix(valid, names),
                              valid["price"].to_numpy() - reference(valid, target),
                              reference=data)
    boosters, used = [], []
    for index, alpha in enumerate(QUANTILES):
        config = {**params, "objective": "quantile", "alpha": alpha, "verbosity": -1}
        limit = rounds if isinstance(rounds, int) else rounds[index]
        if valid is None:
            booster = lgb.train(config, data, num_boost_round=limit)
            used.append(limit)
        else:
            booster = lgb.train(config, data, num_boost_round=limit, valid_sets=[holdout],
                                callbacks=[lgb.early_stopping(50, verbose=False)])
            used.append(booster.best_iteration or limit)
            booster = lgb.Booster(model_str=booster.model_to_string(
                num_iteration=booster.best_iteration))
        boosters.append(booster)
    return LgbmModel(names, target, boosters), used
