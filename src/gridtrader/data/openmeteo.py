"""ECMWF forecasts *as issued*: one saved JSON per 00 UTC run, from the Open-Meteo Single Runs API.

Only the standard library, newest run first, resumable (a saved run is never fetched again).
Weather data by Open-Meteo.com (CC BY 4.0).
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

URL = "https://single-runs-api.open-meteo.com/v1/forecast"
# Runs before Cycle 49r1 went live (2024-11-12) are hindcasts: a trader never saw them.
FIRST_RUN = date(2024, 11, 13)
POINTS: dict[str, tuple[float, float]] = {
    "dogger": (54.0, 1.0),
    "anglia": (52.5, 2.2),
    "moray": (58.1, -2.8),
    "irish": (53.9, -3.6),
    "scotland": (55.8, -3.8),
    "london": (51.5, -0.5),
}
VARIABLES = ("wind_speed_100m", "temperature_2m", "shortwave_radiation", "cloud_cover")
MIN_INTERVAL_S = 0.8  # at most 75 requests (450 location calls) a minute across workers


def run_url(run: date) -> str:
    query = {
        "latitude": ",".join(str(lat) for lat, _ in POINTS.values()),
        "longitude": ",".join(str(lon) for _, lon in POINTS.values()),
        "hourly": ",".join(VARIABLES),
        "run": f"{run.isoformat()}T00:00",
        "models": "ecmwf_ifs",
        "forecast_days": 3,
        "wind_speed_unit": "ms",
    }
    return f"{URL}?{urllib.parse.urlencode(query, safe=',:')}"


def usable(payload: object) -> bool:
    """Six points, each with at least 48 hours of non-null wind."""
    if not isinstance(payload, list) or len(payload) != len(POINTS):
        return False
    return all(
        sum(v is not None for v in p["hourly"]["wind_speed_100m"][:48]) == 48 for p in payload
    )


def fetch_run(run: date, folder: Path, attempts: int = 6) -> str:
    target = folder / f"{run.isoformat()}.json"
    if target.exists():
        return "cached"
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(run_url(run), timeout=60) as response:
                payload = json.load(response)
            if not usable(payload):
                return "incomplete"
            temp = target.with_suffix(".tmp")
            temp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
            os.replace(temp, target)
            return "ok"
        except urllib.error.HTTPError as error:
            if error.code == 429:
                reason = error.read().decode("utf-8", "replace")[:200]
                print(f"{run}: rate limited ({reason}), waiting", flush=True)
                time.sleep(65 * (attempt + 1))
            elif error.code == 400:
                return f"refused: {error.read().decode('utf-8', 'replace')[:120]}"
            else:
                time.sleep(5 * (attempt + 1))
        except (OSError, ValueError, KeyError) as error:
            print(f"{run}: {error}", flush=True)
            time.sleep(5 * (attempt + 1))
    return "failed"


def download(folder: Path, last: date, first: date = FIRST_RUN, workers: int = 4) -> dict[str, int]:
    folder.mkdir(parents=True, exist_ok=True)
    runs = [last - timedelta(days=i) for i in range((last - first).days + 1)]
    counts: dict[str, int] = {}

    def one(run: date) -> str:
        started = time.monotonic()
        status = fetch_run(run, folder)
        if status != "cached":
            time.sleep(max(0.0, MIN_INTERVAL_S * workers - (time.monotonic() - started)))
        return status

    with ThreadPoolExecutor(workers) as pool:
        for index, (run, status) in enumerate(zip(runs, pool.map(one, runs), strict=True)):
            key = status.split(":")[0]
            counts[key] = counts.get(key, 0) + 1
            if key not in ("ok", "cached") or index % 50 == 0:
                print(f"{index + 1}/{len(runs)} {run} {status}", flush=True)
    return counts


if __name__ == "__main__":
    from gridtrader.paths import RAW

    newest = date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else date.today()
    print(download(RAW / "weather", newest), flush=True)
