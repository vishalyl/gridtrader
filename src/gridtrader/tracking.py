"""Every number comes from a saved run: reports/runs/<run>.json."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from gridtrader.data.clock import now_utc
from gridtrader.paths import PROJECT, REPORTS


def git_commit() -> str:
    if shutil.which("git") is None:
        return "no-git"

    def git(*args: str) -> str:
        return subprocess.run(["git", "-C", str(PROJECT), *args], capture_output=True, text=True,
                              check=False).stdout.strip()

    head = git("rev-parse", "HEAD") or "uncommitted"
    dirty = git("status", "--porcelain", "--", "src", "configs")
    return f"{head}+dirty" if dirty else head


def save_run(name: str, config: dict[str, Any], results: dict[str, Any], seed: int,
             folder: Path | None = None) -> str:
    """Write one run file and return its id."""
    started = now_utc()
    run_id = f"{name}-{started:%Y%m%dT%H%M%SZ}"
    path = (folder or REPORTS / "runs") / f"{run_id}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    body = {"run_id": run_id, "command": " ".join(["python", *sys.argv]), "config": config,
            "seed": seed, "git_commit": git_commit(), "time_utc": started.isoformat(),
            "output": str(path.relative_to(PROJECT)) if folder is None else str(path),
            "results": results}
    path.write_text(json.dumps(body, indent=1, default=float), encoding="utf-8")
    return run_id
