from datetime import UTC, datetime
from pathlib import Path

import pytest

from gridtrader.adapters.iex import IEXCsvAdapter
from gridtrader.adapters.n2ex import parse_period, parse_prices

FIXTURE = Path(__file__).parent / "fixtures" / "synthetic_iex_fixture.csv"


def test_iex_csv_is_read_in_india_time():
    frame = IEXCsvAdapter(FIXTURE).prices()
    assert frame.height == 3
    assert frame["ts_utc"][0] == datetime(2025, 12, 31, 18, 30, tzinfo=UTC)


def test_iex_adapter_cannot_download():
    text = (Path(__file__).parents[1] / "src/gridtrader/adapters/iex.py").read_text("utf-8")
    assert not any(word in text for word in ("urllib", "httpx", "requests", "http://", "https://"))


def test_n2ex_parsing():
    frame = parse_prices([{"Date": "2026-12-24", "Delivery Period": "23:00 - 00:00",
                           "Price": "70.080000"}])
    assert frame["ts_utc"][0] == datetime(2026, 12, 24, 23, tzinfo=UTC)
    assert abs(frame["price"][0] - 70.08) < 1e-4


def test_half_hour_periods_are_refused():
    with pytest.raises(ValueError, match="hourly only"):
        parse_period("2027-02-01", "00:00 - 00:30")


def test_swapped_demand_dates_are_repaired():
    from datetime import date

    from gridtrader.data.store import true_target

    stamp = datetime(2026, 11, 10, 15, 30, tzinfo=UTC)
    assert true_target("2026-12-11", stamp) == date(2026, 11, 12)
    assert true_target("2026-11-12", stamp) == date(2026, 11, 12)
    assert true_target("2026-03-20", stamp) is None
