"""NESO Data Portal client (standard library only, at most one request a second).

Supported by National Energy SO Open Data, NESO Open Data Licence.
Raw responses are saved outside git; raw prices are never committed.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path
from typing import Any

API = "https://api.neso.energy/api/3/action/"
PRICES = "4f27eea5-7038-4f73-9740-e3e4ad47c26a"
EMBEDDED = {
    2024: "06abd00a-ef6b-488b-9b6d-5e08fdc0c890",
    2025: "fc13df13-2dad-4a1c-b9e3-4569efba4955",
    2026: "31861619-0b86-47ba-bac2-d008a760af54",
}
DEMAND_2DA = {
    "archive": "24abd271-5936-45c7-85f4-2a6b450ef6b7",
    "current": "cda26f27-4bb6-4632-9fb5-2d029ca605e1",
}
SQL_LIMIT = 32000
_last_request = 0.0

Record = dict[str, Any]


def call(action: str, params: dict[str, str], attempts: int = 4) -> tuple[list[Record], str]:
    """Run one action; return its records and the server's Date header."""
    global _last_request
    url = f"{API}{action}?{urllib.parse.urlencode(params)}"
    for attempt in range(attempts):
        time.sleep(max(0.0, 1.0 - (time.monotonic() - _last_request)))
        _last_request = time.monotonic()
        try:
            with urllib.request.urlopen(url, timeout=150) as response:
                body = json.load(response)
                return body["result"]["records"], response.headers["Date"]
        except (OSError, ValueError, KeyError) as error:
            if attempt == attempts - 1:
                raise
            print(f"{action}: {error}; retrying", flush=True)
            time.sleep(5 * (attempt + 1))
    raise AssertionError("unreachable")


def sql(query: str) -> tuple[list[Record], str]:
    records, server_date = call("datastore_search_sql", {"sql": f"{query} LIMIT {SQL_LIMIT}"})
    if len(records) >= SQL_LIMIT:
        raise RuntimeError("result hit the row limit; use smaller pages")
    return records, server_date


def save(records: list[Record], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(records, separators=(",", ":")), encoding="utf-8")
    os.replace(temp, path)


def fetch_prices(first: date, last: date) -> tuple[list[Record], str]:
    return sql(
        f'SELECT "Date","Delivery Period","Price" FROM "{PRICES}" '
        f"WHERE \"Date\" >= '{first}' AND \"Date\" <= '{last}' ORDER BY \"Date\""
    )


def fetch_embedded(year: int, first: date, last: date) -> list[Record]:
    """Issues made 05:00-06:59 UTC, for delivery the same and the next GMT date.

    One OR clause per issue day: the portal's firewall refuses SQL functions.
    """
    clauses = []
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        clauses.append(
            f"(\"Forecast_Datetime\" >= '{day}T05:00:00' "
            f"AND \"Forecast_Datetime\" < '{day}T07:00:00' "
            f"AND \"DATE_GMT\" >= '{day}' AND \"DATE_GMT\" < '{day + timedelta(days=2)}')"
        )
    records, _ = sql(
        'SELECT "DATE_GMT","TIME_GMT","EMBEDDED_WIND_FORECAST","EMBEDDED_SOLAR_FORECAST",'
        '"EMBEDDED_WIND_CAPACITY","EMBEDDED_SOLAR_CAPACITY","Forecast_Datetime" '
        f'FROM "{EMBEDDED[year]}" WHERE {" OR ".join(clauses)}'
    )
    return records


def fetch_demand(source: str) -> list[Record]:
    records, _ = call("datastore_search", {"resource_id": DEMAND_2DA[source], "limit": "32000",
                                           "sort": "_id desc"})
    return records


def resource_modified(resource_id: str) -> str:
    """When the resource's file was last uploaded (UTC)."""
    url = f"{API}resource_show?{urllib.parse.urlencode({'id': resource_id})}"
    with urllib.request.urlopen(url, timeout=60) as response:
        return str(json.load(response)["result"]["last_modified"])


def months(year: int, today: date) -> list[tuple[str, date, date]]:
    """Calendar months up to today, newest first."""
    out = []
    for month in range(12, 0, -1):
        first = date(year, month, 1)
        last = date(year + month // 12, month % 12 + 1, 1) - timedelta(days=1)
        if first <= today:
            out.append((f"{year}-{month:02d}", first, min(last, today)))
    return out


def fetch_demand_all(raw: Path) -> None:
    for source, resource_id in DEMAND_2DA.items():
        records = fetch_demand(source)
        if source == "current":
            # The current file has no FORECAST_TIMESTAMP: its upload time is its issue time.
            stamp = resource_modified(resource_id)
            records = [{**r, "FORECAST_TIMESTAMP": stamp} for r in records]
        save(records, raw / "demand" / f"{source}.json")
        print(f"demand {source}: {len(records)}", flush=True)


def fetch_all(raw: Path, today: date, years: list[int]) -> None:
    """Fetch history. Finished chunks are kept; the chunk holding today is always refreshed."""
    for year in range(2021, today.year + 1):
        path = raw / "prices" / f"{year}.json"
        if year == today.year or not path.exists():
            records, _ = fetch_prices(date(year, 1, 1), date(year, 12, 31))
            save(records, path)
            print(f"prices {year}: {len(records)}", flush=True)
    fetch_demand_all(raw)
    for year in years:
        for name, first, last in months(year, today):
            path = raw / "embedded" / f"{name}.json"
            if last >= today or not path.exists():
                records = fetch_embedded(year, first, last)
                save(records, path)
                print(f"embedded {name}: {len(records)}", flush=True)


if __name__ == "__main__":
    from gridtrader.paths import RAW

    wanted = [int(y) for y in sys.argv[1:]] or [2026]
    fetch_all(RAW, date.today(), wanted)
