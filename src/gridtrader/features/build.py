"""The one function that makes features, used by both the backtest and the live record.

A value may be used for delivery day D only if it was issued at or before 06:59 UTC on D-1,
and a price only if it belongs to delivery day D-1 or earlier.
"""
from __future__ import annotations

import math
from datetime import UTC, date, datetime, timedelta
from typing import cast

import numpy as np
import polars as pl

from gridtrader.data import clock
from gridtrader.data.openmeteo import POINTS
from gridtrader.data.store import Store
from gridtrader.features.calendar import calendar_features

NAN = float("nan")
OFFSHORE = ("dogger", "anglia", "moray", "irish")
ONSHORE = ("scotland", "london")
ASOF_GROUPS = ("price", "weather", "embedded", "demand")


class PriceHistory:
    """Prices known for day D, addressed by (delivery day, CET hour)."""

    def __init__(self, store: Store, day: date, cutoff: datetime) -> None:
        self.days: dict[date, dict[int, float]] = {}
        self.ordered: dict[date, np.ndarray] = {}
        self.asof: datetime | None = None
        for back in range(1, 29):
            source = day - timedelta(days=back)
            frame = store.price_days.get(source)
            if frame is None:
                continue
            frame = frame.filter(pl.col("issued") <= cutoff).sort("ts_utc")
            if frame.is_empty():
                continue
            hours: dict[int, float] = {}
            for hour, price in zip(frame["cet_hour"], frame["price"], strict=True):
                hours.setdefault(hour, price)
            self.days[source] = hours
            self.ordered[source] = frame["price"].to_numpy()
            latest = cast(datetime, frame["issued"].max())
            self.asof = latest if self.asof is None else max(self.asof, latest)

    def same_hour(self, day: date, hour: int) -> float:
        """Same CET hour on `day`; the hour missing on a 23-hour day falls back one hour."""
        hours = self.days.get(day, {})
        return hours.get(hour, hours.get(hour - 1, NAN))


def _nanstat(values: list[float]) -> tuple[float, float]:
    known = [v for v in values if not math.isnan(v)]
    if len(known) < 3:
        return NAN, NAN
    return float(np.mean(known)), float(np.std(known))


def price_features(history: PriceHistory, day: date, hour: int) -> dict[str, float]:
    out = {f"p_d{k}": history.same_hour(day - timedelta(days=k), hour) for k in (1, 2, 3, 7, 14)}
    previous = history.ordered.get(day - timedelta(days=1))
    week = history.ordered.get(day - timedelta(days=7))
    if previous is None:
        summary = dict.fromkeys(("d1_min", "d1_max", "d1_mean", "d1_spread", "d1_last"), NAN)
    else:
        summary = {
            "d1_min": float(previous.min()),
            "d1_max": float(previous.max()),
            "d1_mean": float(previous.mean()),
            "d1_spread": float(previous.max() - previous.min()),
            "d1_last": float(previous[-1]),
        }
    out.update(summary)
    for window in (7, 28):
        values = [history.same_hour(day - timedelta(days=k), hour) for k in range(1, window + 1)]
        out[f"mean{window}"], out[f"std{window}"] = _nanstat(values)
    out["level_d1_d7"] = out["d1_mean"] - (NAN if week is None else float(week.mean()))
    return out


def weather_table(
    store: Store, day: date, cutoff: datetime
) -> tuple[dict[str, np.ndarray], datetime | None]:
    """Weather columns for the delivery hours, from one 00 UTC run.

    The run of D-1; if it did not exist yet at the time of forecasting, the run of D-2.
    """
    hours = clock.delivery_hours(day)
    names = list(POINTS)
    blank = np.full((len(hours), len(names)), np.nan, dtype=np.float64)
    raw = {v: blank.copy() for v in ("wind", "temp", "rad", "cloud")}
    asof = None
    frame = store.weather_runs.get(day - timedelta(days=1))
    if frame is None or frame.filter(pl.col("issued") <= cutoff).is_empty():
        frame = store.weather_runs.get(day - timedelta(days=2))
    if frame is not None:
        frame = frame.filter((pl.col("issued") <= cutoff) & pl.col("ts_utc").is_in(hours))
        if not frame.is_empty():
            asof = cast(datetime, frame["issued"].max())
            position = {t: i for i, t in enumerate(hours)}
            rows = [position[t] for t in frame["ts_utc"]]
            points = frame["point"].to_numpy()
            for key, column in zip(raw, ("wind_speed_100m", "temperature_2m",
                                         "shortwave_radiation", "cloud_cover"), strict=True):
                raw[key][rows, points] = frame[column].to_numpy()
    power = np.minimum(raw["wind"], 12.0) ** 3 / 12.0**3
    off = [names.index(n) for n in OFFSHORE]
    on = [names.index(n) for n in ONSHORE]
    out = {f"wind_{n}": raw["wind"][:, i] for i, n in enumerate(names)}
    out["wp_offshore"] = power[:, off].mean(axis=1)
    out["wp_onshore"] = power[:, on].mean(axis=1)
    out["wp_day_mean"] = np.full(len(hours), power.mean())
    mean_power = power.mean(axis=1)
    out["wp_ramp"] = mean_power - np.concatenate([np.repeat(mean_power[:1], 3), mean_power[:-3]])
    out["temp"] = raw["temp"].mean(axis=1)
    out["temp_day_mean"] = np.full(len(hours), raw["temp"].mean())
    out["heating"] = np.maximum(15.5 - out["temp"], 0.0)
    out["radiation"] = raw["rad"].mean(axis=1)
    out["cloud"] = raw["cloud"].mean(axis=1)
    return out, asof


def embedded_table(
    store: Store, day: date, cutoff: datetime
) -> tuple[dict[str, np.ndarray], datetime | None]:
    """Latest issue at or before the cut-off, averaged over the two half hours."""
    hours = clock.delivery_hours(day)
    columns = ("wind", "solar", "wind_cap", "solar_cap")
    out = {f"emb_{c}": np.full(len(hours), np.nan) for c in columns}
    parts = [store.embedded_days[d] for d in (day - timedelta(days=1), day)
             if d in store.embedded_days]
    asof = None
    if parts:
        frame = pl.concat(parts).filter(
            (pl.col("issued") <= cutoff) & (pl.col("issued") >= cutoff - timedelta(hours=30))
        )
        latest = frame.sort("issued").unique("ts_utc", keep="last")
        hourly = latest.group_by(pl.col("ts_utc").dt.truncate("1h")).agg(
            pl.col("wind", "solar", "wind_cap", "solar_cap").mean(), pl.col("issued").max()
        )
        lookup = {row["ts_utc"]: row for row in hourly.iter_rows(named=True)}
        used = []
        for i, stamp in enumerate(hours):
            row = lookup.get(stamp)
            if row is None:
                continue
            used.append(row["issued"])
            for c in columns:
                out[f"emb_{c}"][i] = NAN if row[c] is None else row[c]
        asof = cast(datetime, max(used)) if used else None
    out["emb_wind_lf"] = out["emb_wind"] / out["emb_wind_cap"]
    out["emb_solar_lf"] = out["emb_solar"] / out["emb_solar_cap"]
    return out, asof


def demand_table(
    store: Store, day: date, cutoff: datetime
) -> tuple[dict[str, np.ndarray], datetime | None]:
    """Two-day-ahead demand, interpolated between its cardinal points."""
    hours = clock.delivery_hours(day)
    points: list[tuple[datetime, float]] = []
    asof = None
    for target in (day - timedelta(days=1), day):
        frame = store.demand_days.get(target)
        if frame is None:
            continue
        frame = frame.filter(pl.col("issued") <= cutoff)
        if frame.is_empty():
            continue
        latest = frame.sort("issued").unique("minute", keep="last")
        start = datetime(target.year, target.month, target.day, tzinfo=UTC)
        points += [(start + timedelta(minutes=m), d)
                   for m, d in zip(latest["minute"], latest["demand"], strict=True)]
        newest = cast(datetime, frame["issued"].max())
        asof = newest if asof is None else max(asof, newest)
    names = ("demand_hour", "demand_night", "demand_morning", "demand_evening", "demand_mean")
    out = {n: np.full(len(hours), np.nan) for n in names}
    if not points:
        return out, asof
    points.sort()
    xs = np.array([p[0].timestamp() for p in points])
    ys = np.array([p[1] for p in points])
    mids = np.array([h.timestamp() + 1800 for h in hours])
    inside = (mids >= xs[0] - 3600) & (mids <= xs[-1] + 3600)
    out["demand_hour"] = np.where(inside, np.interp(mids, xs, ys), np.nan)
    of_day = [(t.hour, d) for t, d in points if t.date() == day]
    windows = {"demand_night": (0, 6), "demand_morning": (6, 12), "demand_evening": (16, 21),
               "demand_mean": (0, 24)}
    for name, (lo, hi) in windows.items():
        inside_window = [d for h, d in of_day if lo <= h < hi]
        if inside_window:
            stat = {"demand_night": min, "demand_morning": max, "demand_evening": max}.get(
                name, lambda v: sum(v) / len(v))
            out[name][:] = stat(inside_window)
    return out, asof


def build_features(day: date, store: Store) -> pl.DataFrame:
    """One row per delivery hour of `day`: identifiers, features and `asof_*` issue times."""
    cutoff = clock.cutoff_utc(day)
    hours = clock.delivery_hours(day)
    history = PriceHistory(store, day, cutoff)
    weather, weather_asof = weather_table(store, day, cutoff)
    embedded, embedded_asof = embedded_table(store, day, cutoff)
    demand, demand_asof = demand_table(store, day, cutoff)
    blocks = {**weather, **embedded, **demand}
    blocks["net_demand"] = demand["demand_hour"] - embedded["emb_solar"] - embedded["emb_wind"]
    rows = []
    for i, stamp in enumerate(hours):
        hour = clock.cet_hour(stamp)
        row = price_features(history, day, hour)
        row.update({k: float(v[i]) for k, v in blocks.items()})
        row.update(calendar_features(day, stamp, hour))
        rows.append(row)
    frame = pl.DataFrame(rows, schema=dict.fromkeys(rows[0], pl.Float32), orient="row")
    stamps = dict(zip(ASOF_GROUPS, (history.asof, weather_asof, embedded_asof, demand_asof),
                      strict=True))
    head = [pl.Series("ts_utc", hours, pl.Datetime("us", "UTC")),
            pl.Series("delivery_day", [day] * len(hours), pl.Date)]
    tail = [pl.Series(f"asof_{k}", [v] * len(hours), pl.Datetime("us", "UTC"))
            for k, v in stamps.items()]
    return frame.select(*head, *frame.columns, *tail)


def feature_names(frame: pl.DataFrame) -> list[str]:
    return [c for c in frame.columns
            if c not in ("ts_utc", "delivery_day", "price") and not c.startswith("asof_")]


def build_table(store: Store, first: date, last: date) -> pl.DataFrame:
    """Features for a range of days with the published price as `price` (NaN if unknown)."""
    frames = []
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        frame = build_features(day, store)
        frames.append(frame.with_columns(pl.Series("price", store.actuals(day), pl.Float32)))
    return pl.concat(frames)
