"""The Keras sequence model. Needs a GPU to be quick:

.venv/Scripts/python.exe \
    scripts/train_keras.py validate|walk

`validate` picks settings and the epoch count on the validation period only.
`walk` refits monthly from January 2026 and saves after every refit (resumable).
"""
from __future__ import annotations

import argparse
import json
import os
import time
from datetime import date

os.environ.setdefault("KERAS_BACKEND", "torch")

import numpy as np
import polars as pl
import yaml

from gridtrader import backtest, evaluate, metrics, tracking
from gridtrader.features.build import feature_names
from gridtrader.models import MEDIAN, keras_seq
from gridtrader.paths import BACKTEST, CLEAN, CONFIGS, REPORTS

LAST = date(2026, 12, 24)
# One GPU job stays under five minutes; run again to continue.
BUDGET_S = float(os.environ.get("GT_BUDGET_S", "270"))
GPU_CAP_GB = 1.3  # this job shares the GPU
MORE = 10  # exit code: settings or months are still missing


def load() -> tuple[pl.DataFrame, keras_seq.Days, dict]:
    config = yaml.safe_load((CONFIGS / "keras.yaml").read_text(encoding="utf-8"))
    table = pl.read_parquet(CLEAN / "hourly.parquet")
    data = keras_seq.build_days(table, feature_names(table.drop("price")), config["target"])
    return table, data, config


def fits(started: float, longest: float) -> bool:
    return time.monotonic() - started + longest < BUDGET_S


def validate(started: float) -> int:
    table, data, config = load()
    train = keras_seq.mask_of(data.days, backtest.TRAIN_FROM, date(2026, 2, 27))
    valid = keras_seq.mask_of(data.days, date(2026, 3, 1), date(2026, 6, 30))
    BACKTEST.mkdir(parents=True, exist_ok=True)
    saved = BACKTEST / "keras_trials.json"
    results = json.loads(saved.read_text(encoding="utf-8")) if saved.exists() else []
    longest = max((r["seconds"] for r in results), default=0.0)
    for params in config["trials"][len(results):]:
        if not fits(started, longest):
            return MORE
        began = time.monotonic()
        prices, epochs, _ = keras_seq.fit_predict(
            data, train, valid, params, config["seeds"][0], config["max_epochs"],
            config["batch_size"], holdout=valid, patience=config["patience"])
        out = np.full((table.height, 7), np.nan)
        keras_seq.to_rows(data, valid, prices, out)
        y = table["price"].to_numpy().astype(float)
        rows = np.isfinite(out[:, 0]) & np.isfinite(y)
        longest = max(longest, time.monotonic() - began)
        results.append({"params": params, "epochs": epochs, "seconds": time.monotonic() - began,
                        "pinball": metrics.mean_pinball(y[rows], out[rows]),
                        "mae": metrics.mae(y[rows], out[rows, MEDIAN])})
        saved.write_text(json.dumps(results), encoding="utf-8")
        print(results[-1], flush=True)
    best = min(results, key=lambda r: r["pinball"])
    run_id = tracking.save_run("keras-validate", config, {"trials": results, "best": best},
                               config["seeds"][0])
    (REPORTS / "keras_chosen.yaml").write_text(
        yaml.safe_dump({"run_id": run_id, "params": best["params"], "epochs": best["epochs"]}),
        encoding="utf-8")
    return 0


def walk(seeds: int, started: float) -> int:
    table, data, config = load()
    chosen = yaml.safe_load((REPORTS / "keras_chosen.yaml").read_text(encoding="utf-8"))
    BACKTEST.mkdir(parents=True, exist_ok=True)
    partial = BACKTEST / "keras_partial.npz"
    out = np.full((table.height, 7), np.nan)
    if partial.exists():
        saved = np.load(partial)
        if str(saved["run"]) == chosen["run_id"] and len(saved["out"]) == table.height:
            out = saved["out"]
    days = evaluate.days_between(evaluate.WALK_FROM, LAST)
    longest = 0.0
    for refit_day, members in backtest.month_blocks(days):
        rows = table["delivery_day"].is_in(members).to_numpy()
        if rows.any() and np.isfinite(out[rows, 0]).all():
            continue
        if not fits(started, longest):
            return MORE
        began = time.monotonic()
        block = keras_seq.walk_forward(
            table, members, data, chosen["params"], chosen["epochs"], config["seeds"][:seeds],
            config["batch_size"])
        out[rows] = block[rows]
        np.savez(partial, out=out, run=chosen["run_id"])
        longest = max(longest, time.monotonic() - began)
        print(f"{refit_day}: {time.monotonic() - began:.0f} s", flush=True)
    path = evaluate.save_raw(table, "keras", out)
    tracking.save_run("keras-walkforward", {**chosen, "seeds": config["seeds"][:seeds]},
                      {"output": str(path)}, config["seeds"][0])
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["validate", "walk"])
    parser.add_argument("--seeds", type=int, default=3)
    args = parser.parse_args()
    started = time.monotonic()
    import torch

    torch.set_num_threads(2)
    if torch.cuda.is_available():
        total = torch.cuda.get_device_properties(0).total_memory
        torch.cuda.set_per_process_memory_fraction(GPU_CAP_GB * 2**30 / total)
    code = validate(started) if args.command == "validate" else walk(args.seeds, started)
    print(f"total {time.monotonic() - started:.0f} s, exit {code}")
    raise SystemExit(code)
