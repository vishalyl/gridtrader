from datetime import UTC, date, datetime

import pytest

from gridtrader.data import clock
from gridtrader.features.build import build_features
from gridtrader.features.calendar import is_holiday


@pytest.mark.parametrize(("day", "hours", "first"), [
    (date(2026, 3, 29), 23, datetime(2026, 3, 28, 23, tzinfo=UTC)),   # spring change
    (date(2026, 10, 25), 25, datetime(2026, 10, 24, 22, tzinfo=UTC)),  # autumn change
    (date(2026, 7, 15), 24, datetime(2026, 7, 14, 22, tzinfo=UTC)),
    (date(2026, 1, 15), 24, datetime(2026, 1, 14, 23, tzinfo=UTC)),
    (date(2027, 1, 1), 24, datetime(2026, 12, 31, 23, tzinfo=UTC)),   # New Year
])
def test_delivery_hours(day, hours, first):
    stamps = clock.delivery_hours(day)
    assert len(stamps) == hours
    assert stamps[0] == first
    assert all(clock.delivery_day(t) == day for t in stamps)


def test_gate_follows_uk_wall_time():
    assert clock.gate_utc(date(2026, 12, 25)) == datetime(2026, 12, 24, 9, 50, tzinfo=UTC)
    assert clock.gate_utc(date(2026, 7, 15)) == datetime(2026, 7, 14, 8, 50, tzinfo=UTC)


def test_cutoff_is_before_every_gate():
    for day in (date(2026, 3, 29), date(2026, 3, 30), date(2026, 10, 26), date(2026, 12, 25)):
        assert clock.cutoff_utc(day) < clock.gate_utc(day)


def test_next_open_day():
    gate = datetime(2026, 12, 24, 9, 50, tzinfo=UTC)
    assert clock.next_open_day(datetime(2026, 12, 24, 9, 49, tzinfo=UTC)) == date(2026, 12, 25)
    assert clock.next_open_day(gate) == date(2026, 12, 26)


def test_uk_bank_holidays():
    for day in (date(2026, 1, 1), date(2026, 4, 3), date(2026, 4, 6), date(2026, 12, 25),
                date(2026, 12, 28), date(2027, 12, 27), date(2027, 12, 28)):
        assert is_holiday(day), day
    assert not is_holiday(date(2026, 12, 26))


@pytest.mark.parametrize(("day", "hours"), [(date(2026, 3, 29), 23), (date(2026, 3, 30), 24)])
def test_features_around_the_spring_change(store, day, hours):
    frame = build_features(day, store)
    assert frame.height == hours
    assert frame["p_d1"].is_finite().all()


def test_features_on_the_25_hour_day():
    from conftest import make_store

    frame = build_features(date(2026, 10, 25), make_store(date(2026, 9, 20), date(2026, 10, 27)))
    assert frame.height == 25
    repeated = frame.filter(frame["hour"] == 2)
    assert repeated.height == 2
    assert repeated["p_d1"][0] == repeated["p_d1"][1]
