"""Write one forecast record before the gate. It reads the real clock and cannot be overridden."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

import numpy as np
import polars as pl
import yaml

from gridtrader import backtest, battery, calibrate
from gridtrader.data import clock, neso, openmeteo
from gridtrader.data.store import Store, load_store
from gridtrader.features.build import build_table
from gridtrader.live import ledger
from gridtrader.models import MEDIAN, QUANTILE_NAMES, baselines, lgbm, sort_quantiles
from gridtrader.paths import CONFIGS, LIVE, MODELS, PROJECT, RAW, REPORTS
from gridtrader.tracking import git_commit

LATE = 3
CLOCK_TOLERANCE_S = 120


class Refused(Exception):
    """The record must not be written."""

    def __init__(self, message: str, code: int = LATE) -> None:
        super().__init__(message)
        self.code = code


def iso(moment: datetime | None) -> str | None:
    return None if moment is None else moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def require_open(day: date) -> datetime:
    now = clock.now_utc()
    if now >= clock.gate_utc(day):
        raise Refused(f"the gate for {day} closed at {iso(clock.gate_utc(day))}; it is {iso(now)}")
    return now


def refresh(day: date, raw: Path = RAW) -> str:
    """Fetch the newest inputs. Returns the NESO server's Date header."""
    today = clock.now_utc().date()
    records, server_date = neso.fetch_prices(date(today.year, 1, 1), date(today.year, 12, 31))
    drift = abs((parsedate_to_datetime(server_date) - clock.now_utc()).total_seconds())
    if drift > CLOCK_TOLERANCE_S:
        raise Refused(f"this PC's clock differs from the server by {drift:.0f} s", code=4)
    neso.save(records, raw / "prices" / f"{today.year}.json")
    attempts = {
        "demand": lambda: neso.fetch_demand_all(raw),
        "embedded": lambda: fetch_live_embedded(day, raw),
        "weather": lambda: [openmeteo.fetch_run(run, raw / "weather", attempts=2)
                            for run in (day - timedelta(days=1), day - timedelta(days=2))
                            if run <= today],
    }
    for name, fetch in attempts.items():
        try:
            fetch()
        except (OSError, ValueError, KeyError, RuntimeError) as error:
            print(f"warning: could not refresh {name}: {error}", flush=True)
    return server_date


def fetch_live_embedded(day: date, raw: Path) -> None:
    """The newest embedded wind and solar issue that the cut-off allows."""
    latest = min(clock.now_utc(), clock.cutoff_utc(day))
    since = latest - timedelta(hours=3)
    records, _ = neso.sql(
        'SELECT "DATE_GMT","TIME_GMT","EMBEDDED_WIND_FORECAST","EMBEDDED_SOLAR_FORECAST",'
        '"EMBEDDED_WIND_CAPACITY","EMBEDDED_SOLAR_CAPACITY","Forecast_Datetime" '
        f'FROM "{neso.EMBEDDED[day.year if day.year in neso.EMBEDDED else 2026]}" '
        f"WHERE \"Forecast_Datetime\" >= '{since:%Y-%m-%dT%H:%M:%S}' "
        f"AND \"Forecast_Datetime\" <= '{latest:%Y-%m-%dT%H:%M:%S}' "
        f"AND \"DATE_GMT\" >= '{day - timedelta(days=1)}' "
        f"AND \"DATE_GMT\" < '{day + timedelta(days=1)}'"
    )
    if records:
        neso.save(records, raw / "embedded" / f"live-{day}-{latest:%d%H%M}.json")


def numbers(values: np.ndarray) -> list[float | None]:
    return [round(float(v), 2) if np.isfinite(v) else None for v in values]


def save_calibration(folder: Path, rows: Any, raw: np.ndarray, done: np.ndarray) -> None:
    """The out-of-sample forecasts the calibration was computed from, and its result."""
    columns = {f"raw_{n}": raw[:, i] for i, n in enumerate(QUANTILE_NAMES)}
    columns |= {f"cal_{n}": done[:, i] for i, n in enumerate(QUANTILE_NAMES)}
    rows.select("ts_utc", "delivery_day", "hour", "price").with_columns(
        **{k: pl.Series(k, v) for k, v in columns.items()}
    ).write_parquet(folder / "calibration.parquet")


def keras_quantiles(table: pl.DataFrame, day: date, window: list[date]) -> tuple[np.ndarray, str]:
    """Calibrated Keras quantiles on the table rows, fitted as in the backtest, on the CPU.

    Monthly refits give the out-of-sample history for calibration; `day` itself is predicted by a
    fit that ends two days before it.
    """
    os.environ["CUDA_VISIBLE_DEVICES"] = "-1"  # never take the GPU; an empty value does not hide it
    os.environ.setdefault("KERAS_BACKEND", "torch")
    from gridtrader.features.build import feature_names
    from gridtrader.models import keras_seq

    config = yaml.safe_load((CONFIGS / "keras.yaml").read_text(encoding="utf-8"))
    chosen = yaml.safe_load((REPORTS / "keras_chosen.yaml").read_text(encoding="utf-8"))
    data = keras_seq.build_days(table, feature_names(table.drop("price")), config["target"])
    settings = (chosen["params"], chosen["epochs"], config["seeds"], config["batch_size"])
    history = keras_seq.walk_forward(table, window, data, *settings)
    train = keras_seq.mask_of(data.days, backtest.TRAIN_FROM, day - timedelta(days=2))
    target = keras_seq.mask_of(data.days, day, day)
    runs = [keras_seq.fit_predict(data, train, target, chosen["params"], seed, chosen["epochs"],
                                  config["batch_size"])[0] for seed in config["seeds"]]
    keras_seq.to_rows(data, target, np.mean(runs, axis=0), history)
    return history, f"keras, {chosen['run_id']}, {len(config['seeds'])} seeds"


def champion_model() -> str:
    path = REPORTS / "champion.json"
    return json.loads(path.read_text(encoding="utf-8"))["champion"] if path.exists() else "lgbm"


def predict(store: Store, day: date, use_lgbm: bool = True) -> dict[str, Any]:
    """Quantiles for every available model, plus what the features lacked."""
    start = backtest.TRAIN_FROM if use_lgbm else day - timedelta(days=100)
    table = build_table(store, start, day)
    target = (table["delivery_day"] == day).to_numpy()
    rows = table.filter(table["delivery_day"] == day)
    out: dict[str, Any] = {"quantiles": {}, "raw": {}, "notes": [], "versions": {}}
    for name in baselines.BASELINES:
        out["quantiles"][name] = baselines.predict(table, name, [day])
        out["versions"][name] = "previous 90 days of residuals by hour"
    path = CONFIGS / "lgbm.yaml"
    if use_lgbm and path.exists():
        try:
            config = yaml.safe_load(path.read_text(encoding="utf-8"))
            out |= {"lgbm_config": config}
            final, _ = lgbm.train(backtest.training_rows(table, day), config["features"],
                                  config["params"], config["target"], config["rounds"])
            raw_q, _ = final.predict(rows)
            window = [day - timedelta(days=k) for k in range(calibrate.WINDOW_DAYS, 0, -1)]
            history, _ = backtest.walk_forward_lgbm(table, window, config)
            history[target] = raw_q
            calibrated = calibrate.calibrate_days(
                history, table["price"].to_numpy(), table["delivery_day"].to_numpy(),
                table["hour"].to_numpy(), [day])
            out["quantiles"]["lgbm"] = calibrated[target]
            out["raw"]["lgbm"] = raw_q
            saved = MODELS / "live" / day.isoformat()
            final.save(saved)
            history_days = table.filter(table["delivery_day"].is_in([*window, day]))
            keep = table["delivery_day"].is_in([*window, day]).to_numpy()
            save_calibration(saved, history_days, history[keep], calibrated[keep])
            out["versions"]["lgbm"] = f"lightgbm, {config['run_id']}, fitted to {day - timedelta(2)}"
            lgbm_calibrated = calibrated
        except Exception as error:  # noqa: BLE001 - a naive record beats a missing one
            out["notes"].append(f"LightGBM failed: {type(error).__name__}: {error}")
    if "lgbm" in out["quantiles"]:
        try:
            history, version = keras_quantiles(table, day, window)
            done = calibrate.calibrate_days(
                history, table["price"].to_numpy(), table["delivery_day"].to_numpy(),
                table["hour"].to_numpy(), [day])
            out["quantiles"]["keras"] = done[target]
            out["versions"]["keras"] = f"{version}, fitted to {day - timedelta(2)}"
            mean = (lgbm_calibrated[target] + done[target]) / 2
            out["quantiles"]["blend"] = sort_quantiles(mean)[0]
            out["versions"]["blend"] = "mean of the calibrated lgbm and keras quantiles"
        except Exception as error:  # noqa: BLE001 - LightGBM alone beats a missing record
            out["notes"].append(f"Keras failed: {type(error).__name__}: {error}")
    for column in ("asof_price", "asof_weather", "asof_embedded", "asof_demand"):
        value = rows[column][0]
        out[column] = value
        if value is None:
            out["notes"].append(f"no {column.removeprefix('asof_')} data issued in time")
    features = rows.drop("price").select(c for c in rows.columns
                                         if not c.startswith("asof_") and c != "price")
    out["feature_hash"] = hashlib.sha256(features.write_csv().encode()).hexdigest()
    out["missing_features"] = [c for c in features.columns if features[c].null_count() == rows.height
                               or (features[c].dtype.is_float() and features[c].is_nan().all())]
    return out


def make_record(day: date, store: Store, server_date: str, use_lgbm: bool = True) -> dict[str, Any]:
    result = predict(store, day, use_lgbm)
    quantiles = result["quantiles"]
    wanted = champion_model()
    primary = next(m for m in (wanted, "lgbm", "naive_mix") if m in quantiles)
    if primary != wanted:
        result["notes"].append(f"the champion {wanted} was not available; used {primary}")
    if not np.isfinite(quantiles[primary]).all():
        raise Refused(f"{primary} has missing values for {day}; not enough price history", code=5)
    hours = clock.delivery_hours(day)
    cell = battery.load_battery()
    plan = battery.optimise(quantiles[primary][:, MEDIAN], cell)
    run = result["asof_weather"]
    lead = "standard" if run is not None and run.date() == day - timedelta(days=1) else "early"
    if day.month == 12 and day.day >= 23 or day.month == 1 and day.day <= 2:
        result["notes"].append("Christmas period: the training data holds one earlier Christmas")
    run_id = result.get("lgbm_config", {}).get("run_id", "")
    if run_id.startswith("lgbm-default"):
        result["notes"].append("default LightGBM settings (target and rounds chosen on "
                               "validation); the 25-setting search had not finished")
    if lead == "early":
        result["notes"].append("early record: written before the weather run a standard record "
                               "uses existed, so older weather and grid forecasts")
    result["notes"].append("no gas or carbon prices; recent power prices carry the level")
    created = require_open(day)
    return {
        "delivery_day": day.isoformat(),
        "created_utc": iso(created),
        "gate_utc": iso(clock.gate_utc(day)),
        "seconds_before_gate": int((clock.gate_utc(day) - created).total_seconds()),
        "server_date": server_date,
        "lead_class": lead,
        "model": primary,
        "model_versions": result["versions"],
        "git_commit": git_commit(),
        "feature_hash": result["feature_hash"],
        "asof": {name: iso(result[f"asof_{name}"])
                 for name in ("price", "weather", "embedded", "demand")},
        "hours": [iso(h) for h in hours],
        "labels_uk": [clock.uk_label(h) for h in hours],
        "forecasts": {
            model: {n: numbers(q[:, i]) for i, n in enumerate(QUANTILE_NAMES)}
            for model, q in quantiles.items()
        },
        "lgbm_uncalibrated": {
            n: numbers(result["raw"]["lgbm"][:, i]) for i, n in enumerate(QUANTILE_NAMES)
        } if "lgbm" in result["raw"] else None,
        "battery_plan": plan,
        "lacked": result["notes"] + ([f"empty features: {', '.join(result['missing_features'])}"]
                                     if result["missing_features"] else []),
        "prev_hash": ledger.last_hash(LIVE),
    }


def commit(paths: list[Path], message: str) -> None:
    """Commit only these files, locally. Nothing is ever pushed."""
    if shutil.which("git") is None or not (PROJECT / ".git").exists():
        print("note: no git repository here, the record is only in the ledger", flush=True)
        return
    names = [str(p.relative_to(PROJECT)) for p in paths]
    for args in (["add", "--", *names], ["commit", "-q", "-m", message, "--", *names]):
        done = subprocess.run(["git", "-C", str(PROJECT), *args], capture_output=True, text=True,
                              check=False)
        if done.returncode:
            print(f"warning: git {args[0]} failed: {done.stderr.strip()}", flush=True)


def run(day: date | None, use_lgbm: bool = True) -> dict[str, Any]:
    day = day or clock.next_open_day(clock.now_utc())
    require_open(day)
    server_date = refresh(day)
    require_open(day)
    record = make_record(day, load_store(RAW), server_date, use_lgbm)
    require_open(day)  # last look at the clock before anything is written
    path, digest = ledger.append(LIVE, record)
    commit([path, path.with_suffix(".sha256"), LIVE / "ledger.jsonl"],
           f"Live record for {day}, {record['seconds_before_gate']} s before the gate")
    return {"path": str(path), "sha256": digest, **{k: record[k] for k in (
        "delivery_day", "created_utc", "seconds_before_gate", "model", "lead_class", "lacked")}}
