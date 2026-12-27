"""Score the Chronos-3 forecasts, an extra added after the final test: python scripts/score_chronos.py

Only Chronos and "same hour yesterday" (needed for rMAE) are scored. The final test is not run
again: its saved run, the app's files and the champion are left as they are.
"""
from __future__ import annotations

import json
from datetime import date

import polars as pl
import yaml

from gridtrader import evaluate, tracking
from gridtrader.paths import CLEAN, CONFIGS, REPORTS

EXTRA = ("chronos", "chronos_cov")
LABEL = ("Added after the final test was run and seen. Not part of the choice of the headline "
         "model, which is unchanged.")


def main() -> None:
    splits = yaml.safe_load((CONFIGS / "splits.yaml").read_text(encoding="utf-8"))
    table = pl.read_parquet(CLEAN / "hourly.parquet")
    everything = evaluate.assemble(table, blend=False)
    models = {name: everything[name] for name in (*EXTRA, "naive_d1")}
    final = json.loads(max((REPORTS / "runs").glob("eval-test-*.json"))
                       .read_text(encoding="utf-8"))["results"]
    periods = {}
    for period in ("validation", "test"):
        first, last = (date.fromisoformat(d) for d in splits[period])
        report = evaluate.evaluate(table, models, first, last, f"eval-extra-chronos-{period}")
        report["rows"] = [r for r in report["rows"] if r["model"] in EXTRA]
        periods[period] = report
    if periods["test"]["n_hours"] != final["n_hours"]:
        raise SystemExit("not the same hours as the final test; the scores would not compare")
    saved = tracking.save_run("eval-extra-chronos", {"models": list(EXTRA), "label": LABEL},
                              {"label": LABEL, **periods}, 0)
    print(saved)
    for period, report in periods.items():
        for r in report["rows"]:
            print(f"{period:11s}{r['model']:12s} MAE {r['mae']:.2f} pinball {r['pinball']:.3f} "
                  f"cov80 {r['coverage80']:.1%}")


if __name__ == "__main__":
    main()
