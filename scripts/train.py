"""Tune LightGBM on the validation period only and freeze the settings in configs/lgbm.yaml.

python scripts/train.py tune [--settings N]
"""
from __future__ import annotations

import argparse
import sys
from datetime import date
from typing import Any

import lightgbm as lgb
import numpy as np
import polars as pl
import yaml

from gridtrader import backtest, metrics, tracking
from gridtrader.data.store import load_store
from gridtrader.features.build import build_table, feature_names
from gridtrader.models import lgbm
from gridtrader.paths import CLEAN, CONFIGS, RAW

SEED = 20261224
VALIDATION = (date(2026, 3, 1), date(2026, 6, 30))
BASE = {"learning_rate": 0.04, "num_leaves": 15, "min_data_in_leaf": 60, "feature_fraction": 0.8,
        "bagging_fraction": 0.8, "bagging_freq": 1, "lambda_l2": 2.0, "num_threads": 1,
        "seed": SEED, "deterministic": True, "force_col_wise": True}


def table_until(last: date, rebuild: bool = True) -> pl.DataFrame:
    path = CLEAN / "hourly.parquet"
    if path.exists() and not rebuild:
        return pl.read_parquet(path)
    table = build_table(load_store(RAW), backtest.TRAIN_FROM, last)
    path.parent.mkdir(parents=True, exist_ok=True)
    table.write_parquet(path)
    return table


def score(table: pl.DataFrame, names: list[str], params: dict[str, Any], target: str) -> dict:
    """Fit on train, early-stop and score on validation."""
    day = pl.col("delivery_day")
    train = table.filter(day <= date(2026, 2, 27))
    valid = table.filter(day.is_between(*VALIDATION) & pl.col("price").is_finite())
    model, rounds = lgbm.train(train, names, params, target, 3000, valid=valid)
    q, crossed = model.predict(valid)
    y = valid["price"].to_numpy()
    return {"params": params, "target": target, "rounds": rounds, "crossed_rows": crossed,
            "pinball": metrics.mean_pinball(y, q), "mae": metrics.mae(y, q[:, 3]),
            "naive_d1_mae": metrics.mae(y, valid["p_d1"].to_numpy()), "rows": valid.height}


def candidates(count: int) -> list[tuple[dict[str, Any], str]]:
    """Targets first at the base settings, then a seeded random search."""
    out = [(BASE, t) for t in ("level", "naive_d1", "naive_mix", "mean7")]
    rng = np.random.default_rng(SEED)
    for _ in range(count):
        params = BASE | {
            "num_leaves": int(rng.choice([7, 15, 31, 63])),
            "min_data_in_leaf": int(rng.choice([30, 60, 120, 240])),
            "feature_fraction": float(rng.choice([0.5, 0.65, 0.8, 1.0])),
            "lambda_l2": float(rng.choice([0.0, 1.0, 3.0, 10.0])),
            "learning_rate": float(rng.choice([0.01, 0.02, 0.04])),
        }
        out.append((params, ""))
    return out


def freeze(best: dict, names: list[str], run_id: str) -> None:
    frozen = {"run_id": run_id, "target": best["target"], "rounds": best["rounds"],
              "params": best["params"], "features": names}
    (CONFIGS / "lgbm.yaml").write_text(yaml.safe_dump(frozen, sort_keys=False), encoding="utf-8")
    print(f"frozen from {run_id}")


def quick() -> None:
    """Default settings: pick the target on the validation median, then fit all quantiles."""
    table = pl.read_parquet(CLEAN / "hourly.parquet")
    names = feature_names(table)
    day = pl.col("delivery_day")
    train = table.filter((day <= date(2026, 2, 27)) & pl.col("price").is_finite())
    valid = table.filter(day.is_between(*VALIDATION) & pl.col("price").is_finite())
    trials = {}
    for target in ("naive_d1", "naive_mix", "mean7"):
        data = lgb.Dataset(lgbm.matrix(train, names),
                           train["price"].to_numpy() - lgbm.reference(train, target))
        holdout = lgb.Dataset(lgbm.matrix(valid, names),
                              valid["price"].to_numpy() - lgbm.reference(valid, target),
                              reference=data)
        booster = lgb.train({**BASE, "objective": "quantile", "alpha": 0.5, "verbosity": -1},
                            data, 1500, valid_sets=[holdout],
                            callbacks=[lgb.early_stopping(50, verbose=False)])
        trials[target] = booster.best_score["valid_0"]["quantile"]
        print(target, "median pinball", round(trials[target], 3), "rounds",
              booster.best_iteration, flush=True)
    target = min(trials, key=trials.get)
    result = score(table, names, BASE, target)
    print(f"{target}: pinball {result['pinball']:.3f} mae {result['mae']:.3f} "
          f"naive_d1 {result['naive_d1_mae']:.3f} rounds {result['rounds']}")
    run_id = tracking.save_run(
        "lgbm-default", {"validation": [str(d) for d in VALIDATION], "params": BASE,
                         "features": names},
        {"median_pinball_by_target": trials, "chosen": result}, SEED)
    freeze(result, names, run_id)


def tune(settings: int, last: date) -> None:
    table = table_until(last)
    names = feature_names(table)
    results: list[dict] = []
    best_target = "level"
    for params, target in candidates(settings):
        result = score(table, names, params, target or best_target)
        results.append(result)
        best = min(results, key=lambda r: r["pinball"])
        best_target = best["target"]
        print(f"{len(results):2d} {result['target']:9s} pinball {result['pinball']:.3f} "
              f"mae {result['mae']:.3f} naive_d1 {result['naive_d1_mae']:.3f}", flush=True)
    run_id = tracking.save_run(
        "lgbm-tune", {"validation": [str(d) for d in VALIDATION], "base": BASE,
                      "settings": len(results), "features": names},
        {"best": best, "all": results}, SEED)
    freeze(best, names, run_id)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["quick", "tune"])
    parser.add_argument("--settings", type=int, default=25)
    parser.add_argument("--last", type=date.fromisoformat, default=date(2026, 6, 30))
    args = parser.parse_args()
    quick() if args.command == "quick" else tune(args.settings, args.last)
    sys.exit(0)
