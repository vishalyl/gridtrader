"""Append-only, hash-chained live records. Nothing here ever overwrites a file."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

GENESIS = "0" * 64


def canonical(body: dict[str, Any]) -> bytes:
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                      allow_nan=False).encode("utf-8")


def entries(live: Path) -> list[dict[str, Any]]:
    path = live / "ledger.jsonl"
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def last_hash(live: Path) -> str:
    chain = entries(live)
    return str(chain[-1]["sha256"]) if chain else GENESIS


def append(live: Path, record: dict[str, Any]) -> tuple[Path, str]:
    """Write the record, its .sha256 and one ledger line. `record` must carry `prev_hash`."""
    if record["prev_hash"] != last_hash(live):
        raise RuntimeError("the ledger moved while the record was being made")
    created = record["created_utc"].replace(":", "").replace("-", "")
    path = live / "records" / f"{record['delivery_day']}__{created}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    data = canonical(record)
    digest = hashlib.sha256(data).hexdigest()
    with path.open("xb") as handle:
        handle.write(data)
    with path.with_suffix(".sha256").open("xb") as handle:
        handle.write(f"{digest}  {path.name}\n".encode())
    line = {"day": record["delivery_day"], "created_utc": record["created_utc"],
            "file": f"records/{path.name}", "sha256": digest, "prev_hash": record["prev_hash"]}
    with (live / "ledger.jsonl").open("ab") as handle:
        handle.write(canonical(line) + b"\n")
    return path, digest


def verify(live: Path) -> list[str]:
    """Every problem found in the chain; an empty list means it is intact."""
    problems: list[str] = []
    previous = GENESIS
    listed = set()
    for number, entry in enumerate(entries(live), start=1):
        path = live / entry["file"]
        listed.add(path.name)
        if entry["prev_hash"] != previous:
            problems.append(f"entry {number}: chain broken")
        previous = entry["sha256"]
        if not path.exists():
            problems.append(f"entry {number}: {entry['file']} is missing")
            continue
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            problems.append(f"entry {number}: {entry['file']} was changed")
            continue
        record = json.loads(data)
        if record["prev_hash"] != entry["prev_hash"] or record["delivery_day"] != entry["day"]:
            problems.append(f"entry {number}: record and ledger disagree")
        side = path.with_suffix(".sha256")
        if not side.exists() or side.read_text(encoding="utf-8").split()[0] != entry["sha256"]:
            problems.append(f"entry {number}: .sha256 file does not match")
        if not record["created_utc"] < record["gate_utc"]:
            problems.append(f"entry {number}: created after the gate")
    for path in sorted((live / "records").glob("*.json")):
        if path.name not in listed:
            problems.append(f"{path.name} is not in the ledger")
    return problems
