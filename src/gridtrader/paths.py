"""Where things live. Data is kept in data/, which git ignores."""
from __future__ import annotations

import os
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("GRIDTRADER_DATA", PROJECT / "data"))
RAW = DATA / "raw"
CLEAN = DATA / "clean"
BACKTEST = DATA / "backtest"
MODELS = DATA / "models"
CONFIGS = PROJECT / "configs"
LIVE = PROJECT / "live"
REPORTS = PROJECT / "reports"
