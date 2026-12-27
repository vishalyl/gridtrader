"""Write contracts/openapi.json and contracts/examples/*.json from the API itself, on real data.

python scripts/export_contracts.py [--openapi-only]
"""
from __future__ import annotations

import argparse
import json
from typing import Any

from fastapi.testclient import TestClient

from gridtrader.api.main import create_app
from gridtrader.paths import PROJECT

OUT = PROJECT / "contracts"


def write(path: str, body: Any) -> None:
    target = OUT / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(body, indent=1) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--openapi-only", action="store_true")
    args = parser.parse_args()
    app = create_app()
    write("openapi.json", app.openapi())
    if args.openapi_only:
        return
    client = TestClient(app)

    def get(name: str, url: str) -> Any:
        response = client.get(url)
        response.raise_for_status()
        write(f"examples/{name}.json", response.json())
        return response.json()

    get("health", "/api/health")
    meta = get("meta", "/api/meta")
    get("terrain", "/api/terrain?days=14")
    get("live", "/api/live")
    get("results", "/api/results")
    get("drift", "/api/drift")
    get("recent", "/api/recent")
    day = meta["splits"]["test"][1]
    get("day", f"/api/day/{day}")
    plan = client.post("/api/plan", json={"day": day, "model": meta["champion"]})
    plan.raise_for_status()
    write("examples/plan.json", plan.json())
    start = client.post("/api/game/start", json={"seed": 7}).json()
    write("examples/game_start.json", start)
    size = len(start["hours"])
    actions = ["buy" if i in (2, 3) else "sell" if i in (17, 18) else "hold" for i in range(size)]
    url = f"/api/game/{start['game_id']}/play"
    write("examples/game_play.json", client.post(url, json={"actions": actions}).json())
    write("examples/error.json", client.post(url, json={"actions": actions}).json())


if __name__ == "__main__":
    main()
