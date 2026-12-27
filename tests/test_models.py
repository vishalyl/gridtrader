from datetime import date

import numpy as np
import polars as pl

from conftest import make_store, poison
from gridtrader.features.build import build_table, feature_names
from gridtrader.models import baselines, keras_seq, sort_quantiles


def test_sorting_counts_crossed_rows():
    values, crossed = sort_quantiles(np.array([[1.0, 3, 2], [1, 2, 3]]))
    assert crossed == 1 and np.all(np.diff(values, axis=1) >= 0)


def test_baseline_intervals_use_only_earlier_days():
    store = make_store()
    day = date(2026, 4, 10)
    table = build_table(store, date(2026, 3, 1), day)
    first = baselines.predict(table, "naive_d1", [day])
    spoiled = table.with_columns(pl.when(pl.col("delivery_day") >= day).then(1e6)
                                 .otherwise(pl.col("price")).alias("price"))
    assert np.array_equal(first, baselines.predict(spoiled, "naive_d1", [day]))
    assert np.all(np.diff(first, axis=1) >= 0)


def test_keras_history_ends_before_the_delivery_day():
    day = date(2026, 3, 20)
    store = make_store()
    clean = build_table(store, date(2026, 3, 1), day)
    dirty = build_table(poison(store, day), date(2026, 3, 20), day)
    table = pl.concat([clean.filter(pl.col("delivery_day") < day), dirty])
    names = feature_names(clean)
    a = keras_seq.build_days(clean, names, "mean7")
    b = keras_seq.build_days(table, names, "mean7")
    assert a.days[-1] == b.days[-1] == day
    assert np.array_equal(a.history[-1], b.history[-1])
    assert np.array_equal(a.future[-1], b.future[-1], equal_nan=True)
