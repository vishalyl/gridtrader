"""Time rules in one place. Everything is stored in UTC.

The auction's delivery day is the CET/CEST calendar day, so it has 23, 24 or 25 hours.
"""
from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

CET = ZoneInfo("Europe/Brussels")
LONDON = ZoneInfo("Europe/London")
HOUR = timedelta(hours=1)


def now_utc() -> datetime:
    """The real clock. The live tool has no way to override it."""
    return datetime.now(UTC)


def delivery_hours(day: date) -> list[datetime]:
    """UTC start of every delivery hour of one CET day, in order."""
    start = datetime.combine(day, time(0), CET).astimezone(UTC)
    end = datetime.combine(day + timedelta(days=1), time(0), CET).astimezone(UTC)
    return [start + i * HOUR for i in range(int((end - start) / HOUR))]


def delivery_day(ts_utc: datetime) -> date:
    return ts_utc.astimezone(CET).date()


def cet_hour(ts_utc: datetime) -> int:
    return ts_utc.astimezone(CET).hour


def uk_label(ts_utc: datetime) -> str:
    return ts_utc.astimezone(LONDON).strftime("%H:%M")


def gate_utc(day: date) -> datetime:
    """09:50 UK wall time on the day before delivery."""
    return datetime.combine(day - timedelta(days=1), time(9, 50), LONDON).astimezone(UTC)


def cutoff_utc(day: date) -> datetime:
    """No input issued after this may be used to forecast `day`."""
    return datetime.combine(day - timedelta(days=1), time(6, 59), UTC)


def price_published_utc(day: date) -> datetime:
    """Auction results for `day` are out at about 10:00 UK time the day before."""
    return datetime.combine(day - timedelta(days=1), time(10, 0), LONDON).astimezone(UTC)


def next_open_day(now: datetime) -> date:
    """The first delivery day whose gate is still in the future."""
    day = now.astimezone(CET).date()
    while gate_utc(day) <= now:
        day += timedelta(days=1)
    return day
