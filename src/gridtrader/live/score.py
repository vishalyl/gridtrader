"""Score counted records once their prices are published. Records are never touched."""
from __future__ import annotations

import json
from datetime import date
from typing import Any

import numpy as np

from gridtrader import battery, metrics
from gridtrader.data import clock, neso
from gridtrader.data.store import Store, load_store
from gridtrader.live import ledger
from gridtrader.models import MEDIAN, QUANTILE_NAMES
from gridtrader.paths import LIVE, RAW


def counted_records() -> dict[str, dict[str, Any]]:
    """For each delivery day, the last record written before its gate."""
    out: dict[str, dict[str, Any]] = {}
    for entry in ledger.entries(LIVE):
        record = json.loads((LIVE / entry["file"]).read_bytes())
        if record["created_utc"] < record["gate_utc"]:
            out[record["delivery_day"]] = {**record, "sha256": entry["sha256"]}
    return out


def score_record(record: dict[str, Any], store: Store) -> dict[str, Any] | None:
    day = date.fromisoformat(record["delivery_day"])
    actual = store.actuals(day).astype(float)
    if not np.isfinite(actual).all():
        return None
    cell = battery.load_battery()
    models = {}
    for name, block in record["forecasts"].items():
        q = np.array([block[n] for n in QUANTILE_NAMES], dtype=float).T
        plan = battery.optimise(q[:, MEDIAN], cell)
        models[name] = {
            "mae": metrics.mae(actual, q[:, MEDIAN]),
            "pinball": metrics.mean_pinball(actual, q),
            "coverage80": metrics.coverage(actual, q[:, 1], q[:, 5]),
            "battery_gbp": battery.profit(np.array(plan["charge_mw"]),
                                          np.array(plan["discharge_mw"]), actual, cell),
        }
    mine = models[record["model"]]
    return {
        "delivery_day": record["delivery_day"], "record_sha256": record["sha256"],
        "model": record["model"], "scored_utc": clock.now_utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mae": mine["mae"], "baseline_mae": models["naive_d1"]["mae"],
        "coverage80": mine["coverage80"], "hours": len(actual), "models": models,
        "perfect_battery_gbp": battery.optimise(actual, cell)["expected_profit_gbp"],
        "actual": [round(float(v), 2) for v in actual],
        "note": "One day is an anecdote, not evidence of skill.",
    }


def run() -> list[str]:
    problems = ledger.verify(LIVE)
    if problems:
        raise SystemExit("ledger check failed: " + "; ".join(problems))
    year = clock.now_utc().year
    records, _ = neso.fetch_prices(date(year, 1, 1), date(year, 12, 31))
    neso.save(records, RAW / "prices" / f"{year}.json")
    store = load_store(RAW)
    lines = []
    for day, record in counted_records().items():
        target = LIVE / "scores" / f"{day}.json"
        if target.exists():
            lines.append(f"{day}: already scored")
            continue
        result = score_record(record, store)
        if result is None:
            lines.append(f"{day}: waiting for prices")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("x", encoding="utf-8") as handle:
            json.dump(result, handle, indent=1)
        others = ", ".join(f"{name} {block['mae']:.2f}" for name, block in result["models"].items()
                           if name != result["model"])
        lines.append(f"{day}: {result['model']} MAE {result['mae']:.2f}, 80% coverage "
                     f"{result['coverage80']:.0%}; {others}. One day is an anecdote.")
    return lines
