"""Great Britain N2EX day-ahead prices as published by NESO (hourly, fixed GMT, GBP/MWh)."""
from __future__ import annotations

import json
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import polars as pl


def parse_period(day: str, period: str) -> datetime:
    """('2026-12-24', '22:00 - 23:00') -> start in UTC. Only 60-minute periods are accepted."""
    start, end = (part.strip() for part in period.split("-"))
    start_min = int(start[:2]) * 60 + int(start[3:5])
    end_min = int(end[:2]) * 60 + int(end[3:5])
    if (end_min - start_min) % 1440 != 60:
        raise ValueError(f"delivery period {period!r} is not 60 minutes; the model is hourly only")
    return datetime.fromisoformat(f"{day[:10]}T{start}:00").replace(tzinfo=UTC)


def parse_prices(records: list[dict[str, Any]]) -> pl.DataFrame:
    rows = [
        (parse_period(r["Date"], r["Delivery Period"]), float(r["Price"]))
        for r in records
        if r.get("Price") not in (None, "")
    ]
    frame = pl.DataFrame(
        rows, schema={"ts_utc": pl.Datetime("us", "UTC"), "price": pl.Float32}, orient="row"
    )
    return frame.unique("ts_utc", keep="last").sort("ts_utc")


class N2EXAdapter:
    name = "GB N2EX day-ahead"
    currency = "GBP"

    def __init__(self, raw: Path) -> None:
        self.raw = raw

    def prices(self) -> pl.DataFrame:
        records: list[dict[str, Any]] = []
        for path in sorted((self.raw / "prices").glob("*.json")):
            records += json.loads(path.read_text(encoding="utf-8"))
        return parse_prices(records)

    def gate_day_supported(self, day: date) -> bool:
        return True
