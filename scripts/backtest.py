"""Walk-forward forecasts from January 2026: python scripts/backtest.py naive|lgbm."""
from __future__ import annotations

import argparse
from datetime import date

import numpy as np
import polars as pl
import yaml

from gridtrader import backtest, evaluate, tracking
from gridtrader.models import baselines
from gridtrader.paths import CLEAN, CONFIGS

LAST = date(2026, 12, 24)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=["naive", "lgbm"])
    model = parser.parse_args().model
    table = pl.read_parquet(CLEAN / "hourly.parquet")
    days = evaluate.days_between(evaluate.WALK_FROM, LAST)
    if model == "naive":
        for name in baselines.BASELINES:
            q = baselines.predict(table, name, days)
            full = np.full((table.height, q.shape[1]), float("nan"))
            full[table["delivery_day"].is_in(days).to_numpy()] = q
            evaluate.save_raw(table, name, full)
        return
    config = yaml.safe_load((CONFIGS / "lgbm.yaml").read_text(encoding="utf-8"))
    q, crossed = backtest.walk_forward_lgbm(table, days, config)
    path = evaluate.save_raw(table, "lgbm", q)
    rows = int(table["delivery_day"].is_in(days).sum())
    run = tracking.save_run("lgbm-walkforward", config,
                            {"output": str(path), "rows": rows, "rows_sorted": crossed},
                            config["params"]["seed"])
    print(run, f"crossed quantiles sorted in {crossed} of {rows} rows")


if __name__ == "__main__":
    main()
