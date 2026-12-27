"""Calibrate, score and export what the app reads.

python scripts/export_app_data.py validation   choose the champion (never looks at the test)
python scripts/export_app_data.py test         the final test table and the app's files
"""
from __future__ import annotations

import argparse
import json
from datetime import date

import polars as pl
import yaml

from gridtrader import drift, evaluate, tracking
from gridtrader.features.build import feature_names
from gridtrader.paths import BACKTEST, CLEAN, CONFIGS, REPORTS

# Declared in every evaluation record, so the test table cannot be read without it.
SEEN_BEFORE = (
    "Part of the test period was seen before the final run: the preview export served forecasts "
    "for test days, drift.json used their errors, and diagnose-recent-20261224T091133Z scored "
    "26 Oct to 23 Dec. Nothing was tuned on it: model settings were chosen on 1 Mar to 30 Jun.")


# The headline rule, committed before the final test run: the champion is the model with the
# lowest mean pinball loss on the monthly walk-forward forecasts of the validation period
#. The test period plays no part in the choice.
SELECTION_NOTE = (
    "Validation scores flatter the trained models: LightGBM's settings and boosting rounds and "
    "Keras's settings and epoch count were chosen on 1 Mar to 30 Jun (early stopping on those "
    "days). Chronos-3 has nothing tuned. Keras's trial score of MAE 11.75 came from one fit "
    "stopped on those days; the tables show walk-forward scores with the count frozen.")


def splits(name: str) -> tuple[date, date]:
    config = yaml.safe_load((CONFIGS / "splits.yaml").read_text(encoding="utf-8"))
    first, last = (date.fromisoformat(d) for d in config[name])
    return first, last


def champion() -> str:
    return json.loads((REPORTS / "champion.json").read_text(encoding="utf-8"))["champion"]


def export_forecasts(table: pl.DataFrame, models: dict) -> None:
    frames = []
    for name, block in models.items():
        keep = pl.Series(pl.Series(block["cal"][:, 3]).is_finite())
        frames.append(evaluate.to_frame(table.filter(keep), name, block["cal"][keep.to_numpy()]))
    pl.concat(frames).write_parquet(BACKTEST / "forecasts.parquet")


def export_drift(table: pl.DataFrame, models: dict, report: dict, name: str) -> None:
    """reports/drift.json and the champion log."""
    first, last = splits("test")
    valid = evaluate.evaluate(table, models, *splits("validation"), "drift-reference")
    reference = next(r["mae"] for r in valid["rows"] if r["model"] == name)
    rows = evaluate.period_rows(table, models, splits("validation")[1], last)
    series = drift.performance_series(
        table["delivery_day"].to_numpy()[rows], table["price"].to_numpy().astype(float)[rows],
        models[name]["cal"][rows])
    features = drift.feature_drift(table, feature_names(table.drop("price")),
                                   splits("train")[1], last)
    body = drift.report(features, series, reference,
                        tracking.now_utc().strftime("%Y-%m-%dT%H:%M:%SZ"))
    (REPORTS / "drift.json").write_text(json.dumps(body, indent=1), encoding="utf-8")
    log = evaluate.simulate_champion(table, models, name, first, last)
    (REPORTS / "champion_log.jsonl").write_text(
        "".join(json.dumps(entry) + "\n" for entry in log), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("period", choices=["validation", "test", "preview"])
    period = parser.parse_args().period
    table = pl.read_parquet(CLEAN / "hourly.parquet")
    models = evaluate.assemble(table)
    first, last = splits("validation" if period == "preview" else period)
    run_id = f"eval-{period}-{tracking.now_utc():%Y%m%dT%H%M%SZ}"
    report = evaluate.evaluate(table, models, first, last, run_id)
    report["notes"] = [SELECTION_NOTE, SEEN_BEFORE]
    saved = tracking.save_run(f"eval-{period}", {"models": sorted(models), "period": period,
                               "seen_before": SEEN_BEFORE, "selection_note": SELECTION_NOTE},
                              report, 0)
    for row in report["rows"]:
        row["run_id"] = saved
    REPORTS.mkdir(exist_ok=True)
    if period == "preview":  # app files before the final models exist; the test is not scored
        report["failures"], report["champion"] = [], "lgbm"
        (REPORTS / "results.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
        export_forecasts(table, models)
        export_drift(table, models, report, "lgbm")
    elif period == "validation":
        best = min(report["rows"], key=lambda r: r["pinball"])["model"]
        (REPORTS / "champion.json").write_text(json.dumps(
            {"champion": best, "chosen_on": "validation mean pinball", "run_id": saved}),
            encoding="utf-8")
        print("champion:", best)
    else:
        failures = REPORTS / "failures.json"
        report["failures"] = (json.loads(failures.read_text(encoding="utf-8"))
                              if failures.exists() else [])
        report["champion"] = champion()
        (REPORTS / "results.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
        export_forecasts(table, models)
        export_drift(table, models, report, champion())
    print(f"{'model':12s}{'MAE':>8s}{'rMAE':>7s}{'pinball':>9s}{'cov80':>7s}{'GBP/day':>9s}")
    for r in report["rows"]:
        print(f"{r['model']:12s}{r['mae']:8.2f}{r['rmae']:7.3f}{r['pinball']:9.3f}"
              f"{r['coverage80']:7.1%}{r['battery_gbp_per_day']:9.1f}")


if __name__ == "__main__":
    main()
