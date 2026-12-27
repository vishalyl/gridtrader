"""Download all ECMWF runs, newest first: python scripts/fetch_weather.py [YYYY-MM-DD]."""
import runpy
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
runpy.run_module("gridtrader.data.openmeteo", run_name="__main__")
