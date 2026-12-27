"""Download everything (resumable): python scripts/fetch.py [--weather-only | --neso-only]."""
import argparse

from gridtrader.data import clock, neso, openmeteo
from gridtrader.paths import RAW

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--weather-only", action="store_true")
parser.add_argument("--neso-only", action="store_true")
args = parser.parse_args()
today = clock.now_utc().date()
if not args.weather_only:
    neso.fetch_all(RAW, today, [2026, 2025, 2024])
if not args.neso_only:
    print(openmeteo.download(RAW / "weather", today))
