"""Chronos-3 forecasts from January 2026, without and with future covariates.

python scripts/run_chronos.py download
.venv/Scripts/python.exe \
    scripts/run_chronos.py forecast
"""
from __future__ import annotations

import argparse
import time
from datetime import date

import polars as pl
import yaml

from gridtrader import evaluate, tracking
from gridtrader.paths import BACKTEST, CLEAN, CONFIGS

LAST = date(2026, 12, 24)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["download", "forecast"])
    args = parser.parse_args()
    config = yaml.safe_load((CONFIGS / "chronos.yaml").read_text(encoding="utf-8"))
    from huggingface_hub import snapshot_download

    wanted = ["*.safetensors", "*.json", "README.md"]
    if args.command == "download":
        print(snapshot_download(config["model"], allow_patterns=wanted))
        return
    import torch
    from chronos import Chronos3Pipeline

    from gridtrader.models import chronos_zs

    path = snapshot_download(config["model"], allow_patterns=wanted, local_files_only=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(2)
    if device == "cuda":  # this job shares the GPU
        total = torch.cuda.get_device_properties(0).total_memory
        torch.cuda.set_per_process_memory_fraction(1.3 * 2**30 / total)
    started = time.monotonic()
    pipeline = Chronos3Pipeline.from_pretrained(path, device_map=device)
    table = pl.read_parquet(CLEAN / "hourly.parquet")
    days = evaluate.days_between(evaluate.WALK_FROM, LAST)
    for name, covariates in (("chronos", []), ("chronos_cov", config["covariates"])):
        if (BACKTEST / f"raw_{name}.parquet").exists():
            continue
        began = time.monotonic()
        out = chronos_zs.forecast(pipeline, table, days, config, covariates)
        output = evaluate.save_raw(table, name, out)
        tracking.save_run(f"{name}-forecast", {**config, "device": device,
                                               "covariates": covariates},
                          {"output": str(output), "seconds": time.monotonic() - began}, 0)
        print(name, f"{time.monotonic() - began:.0f} s", flush=True)
    print(f"total {time.monotonic() - started:.0f} s on {device}")


if __name__ == "__main__":
    main()
