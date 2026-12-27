"""India Energy Exchange (IEX) day-ahead prices, from a CSV the user supplies.

This module contains NO download code. IEX's terms of use say that, except as expressly
authorised, its content must not be downloaded, copied or extracted. Obtain the file with IEX's
permission and pass its path here.

Expected columns: date (YYYY-MM-DD), block (1..96, 15 minutes each, India time),
price_rs_per_mwh.
"""
from __future__ import annotations

import csv
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import polars as pl

INDIA = ZoneInfo("Asia/Kolkata")
BLOCKS_PER_DAY = 96


class IEXCsvAdapter:
    name = "IEX day-ahead (user-supplied file)"
    currency = "INR"

    def __init__(self, csv_path: Path) -> None:
        self.csv_path = csv_path

    def prices(self) -> pl.DataFrame:
        rows: list[tuple[datetime, float]] = []
        with self.csv_path.open(encoding="utf-8", newline="") as handle:
            for line in csv.DictReader(handle):
                block = int(line["block"])
                if not 1 <= block <= BLOCKS_PER_DAY:
                    raise ValueError(f"block {block} is outside 1..{BLOCKS_PER_DAY}")
                midnight = datetime.fromisoformat(line["date"]).replace(tzinfo=INDIA)
                start = midnight + timedelta(minutes=15 * (block - 1))
                rows.append((start.astimezone(ZoneInfo("UTC")),
                             float(line["price_rs_per_mwh"])))
        schema: dict[str, Any] = {"ts_utc": pl.Datetime("us", "UTC"), "price": pl.Float32}
        return pl.DataFrame(rows, schema=schema, orient="row").sort("ts_utc")

    def gate_day_supported(self, day: date) -> bool:
        return True
