"""How did the walk-forward forecasts the atlas serves do on its latest settled days?

A diagnosis only: nothing is tuned on it. These days lie inside the test period.
python scripts/diagnose_recent.py [--days 59]
"""
from __future__ import annotations

import argparse
import json
from datetime import date, timedelta

import polars as pl

from gridtrader import backtest, metrics, tracking
from gridtrader.paths import BACKTEST, CLEAN, REPORTS

END = date(2026, 12, 23)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=59)
    days = parser.parse_args().days
    table = pl.read_parquet(CLEAN / "hourly.parquet").select("ts_utc", "delivery_day", "price")
    forecasts = pl.read_parquet(BACKTEST / "forecasts.parquet")
    wide = table
    champion = json.loads((REPORTS / "champion.json").read_text(encoding="utf-8"))["champion"]
    for model in dict.fromkeys(("lgbm", champion, "naive_d1", "naive_d7", "naive_mix")):
        wide = wide.join(forecasts.filter(pl.col("model") == model)
                         .select("ts_utc", pl.col("q50").alias(model)), on="ts_utc", how="left")
    first = END - timedelta(days=days - 1)
    window = wide.filter(pl.col("delivery_day").is_between(first, END)).drop_nulls().drop_nans()

    def scores(frame: pl.DataFrame) -> dict:
        y = frame["price"].to_numpy()
        return {"days": frame["delivery_day"].n_unique(), "price_mean": float(y.mean()),
                "bias_lgbm": float((frame["lgbm"].to_numpy() - y).mean()),
                **{f"mae_{m}": metrics.mae(y, frame[m].to_numpy())
                   for m in ("lgbm", "naive_d1", "naive_d7", "naive_mix")},
                "mae_model": metrics.mae(y, frame[champion].to_numpy())}

    months = {str(k[0]): scores(v) for k, v in window.group_by(
        pl.col("delivery_day").dt.strftime("%Y-%m"), maintain_order=True)}
    cutoffs = {f"{refit:%Y-%m}": {"first_day_served": str(members[0]),
                                  "trained_to": str(refit - timedelta(days=2))}
               for refit, members in backtest.month_blocks(
                   sorted(set(window["delivery_day"].to_list())))}
    overlap = any(members[0] <= refit - timedelta(days=2) for refit, members in
                  backtest.month_blocks(sorted(set(window["delivery_day"].to_list()))))
    result = {"model": champion, "window": [str(first), str(END)], "all": scores(window), "by_month": months,
              "training": cutoffs, "any_day_inside_its_training_data": bool(overlap),
              "method": "monthly expanding-window refit, hyperparameters frozen"}
    run = tracking.save_run("diagnose-recent", {"days": days}, result, 0)
    (REPORTS / "recent.json").write_text(json.dumps({**result, "run_id": run}, indent=1),
                                         encoding="utf-8")
    print(run)
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main()
