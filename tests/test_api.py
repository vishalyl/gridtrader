"""Every route against its schema (FastAPI validates responses), game secrecy and single play."""
import json
import re
from datetime import date, timedelta

import numpy as np
import polars as pl
import pytest
from fastapi.testclient import TestClient

from gridtrader.api.data import AppData
from gridtrader.api.main import create_app
from gridtrader.data import clock
from gridtrader.models import QUANTILE_NAMES
from gridtrader.paths import PROJECT

DAYS = [date(2026, 7, 1) + timedelta(days=i) for i in range(12)]


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    root = tmp_path_factory.mktemp("app")
    rng = np.random.default_rng(0)
    rows, forecasts = [], []
    for day in DAYS:
        for stamp in clock.delivery_hours(day):
            price = float(rng.uniform(-10, 150))
            row = {"ts_utc": stamp, "delivery_day": day, "price": price, "p_d1": price + 3,
                   "emb_solar": 100.0}
            row |= {f"wind_{p}": 7.0 for p in ("dogger", "anglia", "moray", "irish", "scotland",
                                               "london")}
            row |= {f"asof_{g}": clock.cutoff_utc(day)
                    for g in ("price", "weather", "embedded", "demand")}
            rows.append(row)
            for model in ("lgbm", "naive_d1"):
                values = np.sort(rng.uniform(0, 150, 7))
                forecasts.append({"ts_utc": stamp, "delivery_day": day, "model": model,
                                  **dict(zip(QUANTILE_NAMES, values, strict=True))})
    pl.DataFrame(rows).write_parquet(root / "hourly.parquet")
    pl.DataFrame(forecasts).write_parquet(root / "forecasts.parquet")
    data = AppData(clean=root, backtest=root, reports=root, live=root / "live")
    return TestClient(create_app(data), raise_server_exceptions=True)


def test_health_meta_terrain_and_day(client):
    health = client.get("/api/health").json()
    assert health["status"] == "degraded" and "results" in health["missing"]
    assert client.get("/api/meta").json()["simulated_money"] is True
    terrain = client.get("/api/terrain?days=7").json()["days"]
    assert len(terrain) == 7 and len(terrain[0]["hours"]) == 24
    body = client.get(f"/api/day/{DAYS[3]}").json()
    assert set(body["forecasts"]) == {"lgbm", "naive_d1"}
    assert body["perfect_plan"]["profit_gbp"] >= body["plan"]["profit_gbp"] - 0.05
    plan = client.post("/api/plan", json={"day": str(DAYS[3]), "model": "lgbm"})
    assert plan.status_code == 200
    live = client.get("/api/live").json()
    assert live["records"] == [] and live["next_delivery_day"]


@pytest.mark.parametrize(("url", "status"), [
    ("/api/day/2030-01-01", 404), ("/api/day/nonsense", 422), ("/api/terrain?days=3", 422),
    ("/api/results", 503), ("/api/drift", 503), ("/api/recent", 503), (f"/api/day/{DAYS[0]}?model=keras", 404),
])
def test_errors_have_one_shape(client, url, status):
    response = client.get(url)
    assert response.status_code == status
    assert set(response.json()["error"]) == {"code", "message"}


def test_game_hides_the_day_and_plays_once(client):
    start = client.post("/api/game/start", json={"seed": 3}).json()
    text = json.dumps(start)
    assert "2026" not in text and "2025" not in text
    url = f"/api/game/{start['game_id']}/play"
    assert client.post(url, json={"actions": ["buy"]}).status_code == 422
    actions = ["buy", "buy", "buy", "sell", "sell", "sell"] + ["hold"] * 18
    result = client.post(url, json={"actions": actions}).json()
    assert result["day"] in {str(d) for d in DAYS}
    assert max(result["you"]["soc_mwh"]) <= 2.0 + 1e-6 and min(result["you"]["soc_mwh"]) >= 0
    assert result["you"]["notes"]
    assert result["perfect"]["profit_gbp"] >= result["you"]["profit_gbp"] - 0.05
    assert result["cumulative"]["you"][-1] == pytest.approx(result["you"]["profit_gbp"], abs=0.05)
    assert client.post(url, json={"actions": actions}).status_code == 409
    assert client.post("/api/game/unknown/play", json={"actions": []}).status_code == 404


def test_models_run_after_the_test_are_a_separate_labelled_block(tmp_path):
    row = dict.fromkeys(("mae", "rmse", "rmae", "pinball", "coverage50", "coverage80",
                         "coverage90", "width80", "winkler80", "battery_gbp_per_day",
                         "capture"), 1.0)
    row |= {"model": "lgbm", "mae_ci": [1, 2], "dm_p": None, "run_id": "final"}
    final = {"period": [str(DAYS[0]), str(DAYS[-1])], "n_days": 12, "rows": [row], "monthly": [],
             "by_hour": [], "failures": []}
    (tmp_path / "results.json").write_text(json.dumps(final), encoding="utf-8")
    data = AppData(clean=tmp_path, backtest=tmp_path, reports=tmp_path, live=tmp_path / "live")
    client = TestClient(create_app(data))
    assert client.get("/api/results").json()["extra"] is None
    (tmp_path / "runs").mkdir()
    test = {**final, "rows": [{**row, "model": "chronos_cov"}]}
    (tmp_path / "runs" / "eval-extra-chronos-x.json").write_text(
        json.dumps({"run_id": "eval-extra-chronos-x", "results": {"test": test}}), encoding="utf-8")
    body = client.get("/api/results").json()
    assert [r["model"] for r in body["rows"]] == ["lgbm"]
    assert body["extra"]["rows"][0]["model"] == "chronos_cov"
    assert body["extra"]["label"] == "run after the final test; not the headline"


def numbers_in(node):
    if isinstance(node, dict):
        node = list(node.values())
    if isinstance(node, list):
        for item in node:
            yield from numbers_in(item)
    elif isinstance(node, (int, float)) and not isinstance(node, bool):
        yield abs(float(node))


def test_what_failed_is_served_and_every_figure_is_in_a_saved_run(tmp_path):
    saved = json.loads((PROJECT / "reports" / "failures.json").read_text(encoding="utf-8"))
    for name in ("results.json", "failures.json"):
        (tmp_path / name).write_bytes((PROJECT / "reports" / name).read_bytes())
    data = AppData(clean=tmp_path, backtest=tmp_path, reports=tmp_path, live=tmp_path / "live")
    served = TestClient(create_app(data)).get("/api/results").json()["failures"]
    assert served == saved and len(served) > 0
    runs = PROJECT / "reports" / "runs"
    final = json.loads(next(runs.glob("eval-test-*.json")).read_text(encoding="utf-8"))["results"]
    for entry in served:
        figures = re.findall(r"£(\d+(?:\.\d+)?)", entry["text"])
        assert entry["run_id"] or not figures
        if entry["run_id"]:
            cited = json.loads((runs / f"{entry['run_id']}.json").read_text(encoding="utf-8"))
            known = [*numbers_in(cited["results"]), *numbers_in(final)]
            for text in figures:
                digits = len(text.partition(".")[2])
                assert any(f"{value:.{digits}f}" == text for value in known), text
