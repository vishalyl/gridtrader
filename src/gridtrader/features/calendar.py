"""England and Wales bank holidays (computed) and daylight geometry."""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta
from functools import cache

ONE_OFF = {date(2022, 6, 2), date(2022, 6, 3), date(2022, 9, 19), date(2023, 5, 8)}
MOVED = {date(2022, 5, 30)}  # replaced by a one-off


def easter(year: int) -> date:
    a, b, c = year % 19, year // 100, year % 100
    d, e = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    length = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 19 * length) // 433
    month = (h + length - 7 * m + 90) // 25
    day = (h + length - 7 * m + 33 * month + 19) % 32
    return date(year, month, day)


def _monday(year: int, month: int, last: bool) -> date:
    if last:
        end = date(year, month + 1, 1) - timedelta(days=1)
        return end - timedelta(days=end.weekday())
    first = date(year, month, 1)
    return first + timedelta(days=(7 - first.weekday()) % 7)


@cache
def holidays(year: int) -> frozenset[date]:
    new_year = date(year, 1, 1)
    new_year += timedelta(days={5: 2, 6: 1}.get(new_year.weekday(), 0))
    christmas = date(year, 12, 25)
    pair = {
        4: (christmas, date(year, 12, 28)),  # Friday: Boxing Day moves to Monday
        5: (date(year, 12, 27), date(year, 12, 28)),
        6: (date(year, 12, 27), date(year, 12, 26)),
    }.get(christmas.weekday(), (christmas, date(year, 12, 26)))
    fixed = {
        new_year,
        easter(year) - timedelta(days=2),
        easter(year) + timedelta(days=1),
        _monday(year, 5, last=False),
        _monday(year, 5, last=True),
        _monday(year, 8, last=True),
        *pair,
    }
    return frozenset((fixed - MOVED) | {d for d in ONE_OFF if d.year == year})


def is_holiday(day: date) -> bool:
    return day in holidays(day.year)


def day_length_hours(day: date, latitude: float = 53.0) -> float:
    angle = 2 * math.pi * (day.timetuple().tm_yday + 10) / 365.25
    declination = math.radians(-23.44) * math.cos(angle)
    x = -math.tan(math.radians(latitude)) * math.tan(declination)
    return 24 / math.pi * math.acos(max(-1.0, min(1.0, x)))


def solar_elevation(ts_utc: datetime, latitude: float = 53.0, longitude: float = -1.5) -> float:
    """Sun height in degrees at the middle of the hour that starts at ts_utc."""
    doy = ts_utc.timetuple().tm_yday
    declination = math.radians(-23.44) * math.cos(2 * math.pi * (doy + 10) / 365.25)
    solar_time = ts_utc.hour + 0.5 + longitude / 15
    hour_angle = math.radians(15 * (solar_time - 12))
    lat = math.radians(latitude)
    sine = math.sin(lat) * math.sin(declination) + math.cos(lat) * math.cos(
        declination
    ) * math.cos(hour_angle)
    return math.degrees(math.asin(sine))


def calendar_features(day: date, ts_utc: datetime, hour: int) -> dict[str, float]:
    weekday = day.weekday()
    month_angle = 2 * math.pi * (day.month - 1) / 12
    return {
        "hour": hour,
        "hour_sin": math.sin(2 * math.pi * hour / 24),
        "hour_cos": math.cos(2 * math.pi * hour / 24),
        "weekday": weekday,
        "weekend": float(weekday >= 5),
        "month_sin": math.sin(month_angle),
        "month_cos": math.cos(month_angle),
        "holiday": float(is_holiday(day)),
        "before_holiday": float(is_holiday(day + timedelta(days=1))),
        "after_holiday": float(is_holiday(day - timedelta(days=1))),
        "xmas_period": float((day.month == 12 and day.day >= 23) or (day.month == 1 and day.day <= 2)),
        "day_length": day_length_hours(day),
        "sun_elevation": solar_elevation(ts_utc),
    }
