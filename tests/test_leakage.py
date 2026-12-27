"""These must pass before any live record is written."""
from datetime import date, timedelta

import numpy as np
import pytest
from polars.testing import assert_frame_equal

from conftest import make_store, poison
from gridtrader.data import clock
from gridtrader.data.store import load_store
from gridtrader.features.build import ASOF_GROUPS, build_features, feature_names
from gridtrader.paths import PROJECT, RAW

DAYS = [date(2026, 3, 10), date(2026, 3, 29), date(2026, 3, 30), date(2026, 4, 1)]


@pytest.mark.parametrize("day", DAYS)
def test_future_poison_changes_nothing(store, day):
    assert_frame_equal(build_features(day, store), build_features(day, poison(store, day)),
                       check_exact=True)


def test_poison_would_be_seen_if_it_were_used(store):
    """The test above can fail: yesterday's price is inside the features."""
    day = date(2026, 3, 10)
    spoiled = poison(store, day - timedelta(days=1))
    assert build_features(day, spoiled)["p_d1"].max() != build_features(day, store)["p_d1"].max()


@pytest.mark.skipif(not (RAW / "prices").exists(), reason="real data not downloaded")
def test_future_poison_on_real_data():
    real = load_store(RAW)
    for day in (date(2026, 3, 29), date(2026, 10, 26), date(2026, 12, 25)):
        assert_frame_equal(build_features(day, real), build_features(day, poison(real, day)),
                           check_exact=True)


@pytest.mark.parametrize("day", DAYS)
def test_issue_times_respect_the_cutoff(store, day):
    frame = build_features(day, store)
    for group in ASOF_GROUPS:
        assert frame[f"asof_{group}"].max() <= clock.cutoff_utc(day)


def test_latest_price_is_from_the_day_before(store):
    day = date(2026, 3, 10)
    frame = build_features(day, store)
    assert frame["asof_price"][0] == clock.price_published_utc(day - timedelta(days=1))


def test_no_price_of_the_target_day_is_a_feature(store):
    day = date(2026, 3, 10)
    frame = build_features(day, store)
    actual = store.actuals(day)
    for name in feature_names(frame):
        assert not np.allclose(frame[name].to_numpy(), actual, equal_nan=False), name


def test_rebuild_is_identical_from_a_fresh_store():
    day = date(2026, 3, 20)
    assert_frame_equal(build_features(day, make_store()), build_features(day, make_store()))


def test_banned_resources_are_not_in_the_code():
    """One-day-ahead demand and day-ahead wind are published after the gate."""
    banned = ("aec5601a-7f3e-4c4c-bf56-d8e4184d3c5b", "b2f03146-f05d-4824-a663-3a4f36090c71",
              "day-ahead-demand-forecast", "day-ahead-wind-forecast", "1-day-ahead")
    for path in (PROJECT / "src").rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        assert not any(word in text for word in banned), path


def test_live_and_backtest_share_one_feature_function():
    text = (PROJECT / "src" / "gridtrader" / "live" / "forecast.py").read_text(encoding="utf-8")
    assert "build_table" in text and "def build_" not in text
