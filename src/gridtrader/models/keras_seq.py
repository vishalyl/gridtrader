"""Keras (torch backend) sequence model.

A GRU reads the 168 hourly prices before the delivery day; its state joins the features of each
delivery hour. The output is the median plus cumulative softplus steps, so quantiles cannot
cross. Short days are padded to 25 hours and masked. Scalers see training rows only.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

import numpy as np
import polars as pl

from gridtrader.models import MEDIAN, QUANTILES
from gridtrader.models.lgbm import reference

os.environ.setdefault("KERAS_BACKEND", "torch")

MAX_HOURS = 25
HISTORY = 168
MISSING = -1e9


@dataclass
class Days:
    """One sample per delivery day."""

    days: list[date]
    history: np.ndarray  # (n, 168) prices before the day
    future: np.ndarray  # (n, 25, features)
    target: np.ndarray  # (n, 25) price - reference, MISSING where unknown or padded
    ref: np.ndarray  # (n, 25)
    rows: list[np.ndarray]  # table row numbers of each day


def build_days(table: pl.DataFrame, names: list[str], target: str) -> Days:
    """Group the hourly table by day. History ends with the day before, never the day itself."""
    price = table["price"].to_numpy().astype(np.float32)
    day_of = table["delivery_day"].to_numpy()
    x = table.select(names).to_numpy().astype(np.float32)
    ref = reference(table, target).astype(np.float32)
    days, history, future, targets, refs, rows = [], [], [], [], [], []
    for value in np.unique(day_of):
        index = np.flatnonzero(day_of == value)
        before = price[: index[0]][-HISTORY:]
        if len(before) < HISTORY:
            continue
        pad = MAX_HOURS - len(index)
        y = price[index] - ref[index]
        days.append(value.astype("datetime64[D]").item())
        history.append(before)
        future.append(np.pad(x[index], ((0, pad), (0, 0))))
        targets.append(np.pad(np.where(np.isfinite(y), y, MISSING), (0, pad),
                              constant_values=MISSING))
        refs.append(np.pad(ref[index], (0, pad)))
        rows.append(index)
    return Days(days, np.stack(history), np.stack(future), np.stack(targets), np.stack(refs), rows)


@dataclass
class Scaler:
    mean: np.ndarray
    std: np.ndarray
    scale: float
    price_mean: float

    @classmethod
    def fit(cls, data: Days, keep: np.ndarray) -> Scaler:
        flat = np.concatenate([data.future[i, : len(data.rows[i])] for i in np.flatnonzero(keep)])
        with np.errstate(invalid="ignore"):
            mean = np.nan_to_num(np.nanmean(flat, axis=0))
            std = np.nan_to_num(np.nanstd(flat, axis=0))
        y = data.target[keep]
        return cls(mean, np.where(std > 1e-6, std, 1.0), float(y[y > MISSING / 2].std()),
                   float(np.nanmean(data.history[keep])))

    def inputs(self, data: Days, keep: np.ndarray) -> list[np.ndarray]:
        history = np.nan_to_num((data.history[keep] - self.price_mean) / self.scale)
        future = (data.future[keep] - self.mean) / self.std
        missing = ~np.isfinite(future)
        flags = missing.any(axis=2, keepdims=True).astype(np.float32)
        future = np.concatenate([np.clip(np.nan_to_num(future), -6, 6), flags], axis=2)
        return [history[..., None].astype(np.float32), future.astype(np.float32)]

    def targets(self, data: Days, keep: np.ndarray) -> np.ndarray:
        y = data.target[keep]
        return np.where(y > MISSING / 2, y / self.scale, MISSING).astype(np.float32)


def pinball_loss(y_true: Any, y_pred: Any) -> Any:
    """Mean pinball over the seven quantiles on the hours that have a price."""
    from keras import ops

    y = ops.expand_dims(y_true, -1)
    mask = ops.cast(y > MISSING / 2, "float32")
    alphas = ops.convert_to_tensor(np.array(QUANTILES, dtype=np.float32))
    diff = (y - y_pred) * mask
    loss = ops.maximum(alphas * diff, (alphas - 1) * diff)
    return ops.sum(loss) / (ops.sum(mask) * len(QUANTILES) + 1e-9)


def monotone(raw: Any) -> Any:
    """(median, six steps) -> seven non-crossing quantiles."""
    from keras import ops

    median = raw[..., :1]
    steps = ops.softplus(raw[..., 1:] - 2.0)
    below = median - ops.flip(ops.cumsum(ops.flip(steps[..., :MEDIAN], -1), -1), -1)
    above = median + ops.cumsum(steps[..., MEDIAN:], -1)
    return ops.concatenate([below, median, above], -1)


def make_model(features: int, params: dict[str, Any]) -> Any:
    import keras
    from keras import layers

    history = keras.Input((HISTORY, 1))
    future = keras.Input((MAX_HOURS, features))
    state = layers.GRU(params["units"])(history)
    joined = layers.Concatenate()([layers.RepeatVector(MAX_HOURS)(state), future])
    hidden = layers.Dense(params["dense"], activation="gelu")(joined)
    hidden = layers.Dropout(params["dropout"])(hidden)
    hidden = layers.Dense(params["dense"] // 2, activation="gelu")(hidden)
    raw = layers.Dense(len(QUANTILES))(hidden)
    output = layers.Lambda(monotone, output_shape=(MAX_HOURS, len(QUANTILES)))(raw)
    model = keras.Model([history, future], output)
    model.compile(keras.optimizers.AdamW(params["learning_rate"], weight_decay=1e-4,
                                         clipnorm=1.0), loss=pinball_loss)
    return model


def mask_of(days: list[date], first: date, last: date) -> np.ndarray:
    return np.array([first <= d <= last for d in days])


def fit_predict(
    data: Days,
    train: np.ndarray,
    predict: np.ndarray,
    params: dict[str, Any],
    seed: int,
    epochs: int,
    batch_size: int,
    holdout: np.ndarray | None = None,
    patience: int = 15,
) -> tuple[np.ndarray, int, float]:
    """Train on `train`, return price quantiles (days, 25, 7), epochs used and holdout loss."""
    import keras

    keras.utils.set_random_seed(seed)
    scaler = Scaler.fit(data, train)
    model = make_model(data.future.shape[2] + 1, params)
    validation, callbacks = None, []
    if holdout is not None:
        validation = (scaler.inputs(data, holdout), scaler.targets(data, holdout))
        callbacks = [keras.callbacks.EarlyStopping(patience=patience, restore_best_weights=True)]
    history = model.fit(scaler.inputs(data, train), scaler.targets(data, train),
                        batch_size=batch_size, epochs=epochs, verbose=0, shuffle=True,
                        validation_data=validation, callbacks=callbacks)
    used, loss = epochs, float(history.history["loss"][-1])
    if holdout is not None:
        curve = history.history["val_loss"]
        used, loss = int(np.argmin(curve)) + 1, float(min(curve)) * scaler.scale
    raw = model.predict(scaler.inputs(data, predict), batch_size=256, verbose=0)
    prices = raw * scaler.scale + data.ref[predict][..., None]
    keras.backend.clear_session()
    return prices, used, loss


def to_rows(data: Days, predict: np.ndarray, prices: np.ndarray, out: np.ndarray) -> None:
    """Write per-day predictions back onto table rows."""
    for block, i in zip(prices, np.flatnonzero(predict), strict=True):
        out[data.rows[i]] = block[: len(data.rows[i])]


def walk_forward(table: pl.DataFrame, days: list[date], data: Days, params: dict[str, Any],
                 epochs: int, seeds: list[int], batch_size: int,
                 done: Any = None) -> np.ndarray:
    """Monthly refits (window ending at D-2), averaged over seeds."""
    from gridtrader.backtest import TRAIN_FROM, month_blocks

    out = np.full((table.height, len(QUANTILES)), np.nan)
    for refit_day, members in month_blocks(days):
        train = mask_of(data.days, TRAIN_FROM, refit_day - timedelta(days=2))
        predict = np.isin(np.array(data.days), np.array(members))
        runs = [fit_predict(data, train, predict, params, s, epochs, batch_size)[0]
                for s in seeds]
        to_rows(data, predict, np.mean(runs, axis=0), out)
        if done:
            done(refit_day, out)
    return out
