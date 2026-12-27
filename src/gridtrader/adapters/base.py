"""What any day-ahead market must provide."""
from __future__ import annotations

from datetime import date
from typing import Protocol

import polars as pl


class MarketAdapter(Protocol):
    name: str
    currency: str

    def prices(self) -> pl.DataFrame:
        """Columns: ts_utc (UTC datetime), price (float), one row per delivery period."""
        ...

    def gate_day_supported(self, day: date) -> bool: ...
