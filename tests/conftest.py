"""A small synthetic market, so tests need neither the network nor the downloads."""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import numpy as np
import polars as pl
import pytest

from gridtrader.data import clock
from gridtrader.data.store import UTC_TYPE, Store, price_frame

FIRST = date(2026, 2, 1)
LAST = date(2026, 4, 15)


def make_store(first: date = FIRST, last: date = LAST, seed: int = 0) -> Store:
    rng = np.random.default_rng(seed)
    start = datetime.combine(first, datetime.min.time(), UTC) - timedelta(hours=2)
    stamps = [start + timedelta(hours=i) for i in range(((last - first).days + 1) * 24 + 4)]
    prices = price_frame(pl.DataFrame({
        "ts_utc": pl.Series(stamps, dtype=UTC_TYPE),
        "price": pl.Series(80 + 20 * np.sin(np.arange(len(stamps)) * 2 * np.pi / 24)
                           + rng.normal(0, 5, len(stamps)), dtype=pl.Float32)}))
    embedded, demand, weather = [], [], []
    for offset in range(-2, (last - first).days + 2):
        day = first + timedelta(days=offset)
        midnight = datetime(day.year, day.month, day.day, tzinfo=UTC)
        for issue_hour in (6, 12):  # the 12:00 issue is after the cut-off of the next day
            for half in range(96):
                embedded.append((midnight + timedelta(minutes=30 * half),
                                 midnight + timedelta(hours=issue_hour),
                                 float(rng.uniform(500, 4000)), float(rng.uniform(0, 8000)),
                                 6000.0, 25000.0))
        for minute in (0, 360, 540, 720, 900, 1080, 1260):
            demand.append((day, minute, float(rng.uniform(20000, 35000)),
                           midnight - timedelta(days=2) + timedelta(hours=16)))
        for hour in range(72):
            for point in range(6):
                weather.append((midnight + timedelta(hours=hour), midnight, point,
                                float(rng.uniform(2, 15)), float(rng.uniform(-2, 18)),
                                float(rng.uniform(0, 500)), float(rng.uniform(0, 100))))
    return Store(
        prices=prices,
        embedded=pl.DataFrame(embedded, orient="row", schema={
            "ts_utc": UTC_TYPE, "issued": UTC_TYPE, "wind": pl.Float32, "solar": pl.Float32,
            "wind_cap": pl.Float32, "solar_cap": pl.Float32}),
        demand=pl.DataFrame(demand, orient="row", schema={
            "target": pl.Date, "minute": pl.Int16, "demand": pl.Float32, "issued": UTC_TYPE}),
        weather=pl.DataFrame(weather, orient="row", schema={
            "ts_utc": UTC_TYPE, "issued": UTC_TYPE, "point": pl.Int8,
            "wind_speed_100m": pl.Float32, "temperature_2m": pl.Float32,
            "shortwave_radiation": pl.Float32, "cloud_cover": pl.Float32}),
    )


def poison(store: Store, day: date) -> Store:
    """1e6 in everything issued after the cut-off and in every price of day D or later."""
    cutoff = clock.cutoff_utc(day)

    def spoil(frame: pl.DataFrame, when: pl.Expr) -> pl.DataFrame:
        values = [c for c, t in frame.schema.items()
                  if t == pl.Float32 and c not in ("point",)]
        return frame.with_columns(
            [pl.when(when).then(1e6).otherwise(pl.col(c)).cast(pl.Float32).alias(c)
             for c in values])

    late = pl.col("issued") > cutoff
    return Store(prices=spoil(store.prices, late | (pl.col("delivery_day") >= day)),
                 embedded=spoil(store.embedded, late), demand=spoil(store.demand, late),
                 weather=spoil(store.weather, late))


@pytest.fixture(scope="session")
def store() -> Store:
    return make_store()
