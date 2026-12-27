"""FastAPI app on 127.0.0.1:8102: the API under /api and the built web app at /."""
from __future__ import annotations

import json
from dataclasses import asdict
from datetime import date, timedelta
from typing import Any

import numpy as np
from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from gridtrader import metrics
from gridtrader.api import schemas
from gridtrader.api.data import AppData, DayData, iso, quantile_block, rounded
from gridtrader.api.game import GameBox, settle
from gridtrader.battery import load_battery, optimise
from gridtrader.data import clock
from gridtrader.models import MEDIAN
from gridtrader.paths import PROJECT

ATTRIBUTIONS = ["Supported by National Energy SO Open Data",
                "Weather data by Open-Meteo.com (CC BY 4.0)"]
CODES = {404: "not_found", 409: "conflict", 422: "invalid", 503: "unavailable"}

EXTRA_LABEL = "run after the final test; not the headline"


def fail(status: int, message: str) -> HTTPException:
    return HTTPException(status, message)


def error_response(status: int, message: str) -> JSONResponse:
    body = {"error": {"code": CODES.get(status, "error"), "message": message}}
    return JSONResponse(body, status_code=status)


def create_app(data: AppData | None = None) -> FastAPI:
    data = data or AppData()
    cell = load_battery()
    games = GameBox(data, cell)
    app = FastAPI(title="GridTrader", version="0.1.0",
                  description="GB N2EX day-ahead forecasts and a simulated battery.")

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, error: HTTPException) -> JSONResponse:
        return error_response(error.status_code, str(error.detail))

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, error: RequestValidationError) -> JSONResponse:
        first = error.errors()[0]
        where = ".".join(str(p) for p in first["loc"])
        return error_response(422, f"{where}: {first['msg']}")

    def loaded() -> dict[date, DayData]:
        days = data.days()
        if not days:
            raise fail(503, "no data yet: run the export script first")
        return days

    def find(day: str) -> DayData:
        try:
            parsed = date.fromisoformat(day)
        except ValueError as error:
            raise fail(422, "day must look like YYYY-MM-DD") from error
        item = loaded().get(parsed)
        if item is None:
            raise fail(404, f"no data for {day}")
        return item

    def plan_for(item: DayData, prices: np.ndarray) -> dict[str, Any]:
        plan = optimise(prices.astype(float), cell)
        if np.isfinite(item.actual).all():
            return settle(plan, item.actual, cell)
        return {**plan, "profit_gbp": None}

    def median(item: DayData, model: str) -> np.ndarray:
        if model not in item.forecasts:
            raise fail(404, f"no {model} forecast for {item.day}")
        return item.forecasts[model][:, MEDIAN]

    @app.get("/api/health", response_model=schemas.Health)
    def health() -> dict[str, Any]:
        days = data.days()
        models = sorted({m for d in days.values() for m in d.forecasts})
        known = [d for d in days.values() if np.isfinite(d.actual).any()]
        through = ""
        if known:
            last = max(known, key=lambda d: d.day)
            index = int(np.max(np.nonzero(np.isfinite(last.actual))[0]))
            through = iso(last.hours[index] + clock.HOUR)
        missing = data.missing()
        return {"status": "degraded" if missing or not days else "ok", "models": models,
                "data_through": through, "missing": missing}

    @app.get("/api/meta", response_model=schemas.Meta)
    def meta() -> dict[str, Any]:
        days = loaded()
        prices = np.concatenate([d.actual for d in days.values()])
        return {"champion": data.champion(), "splits": data.splits, "battery": asdict(cell),
                "attributions": ATTRIBUTIONS, "price_min": float(np.nanmin(prices)),
                "price_max": float(np.nanmax(prices))}

    @app.get("/api/terrain", response_model=schemas.Terrain)
    def terrain(end: str | None = None, days: int = Query(60, ge=7, le=120)) -> dict[str, Any]:
        everything = loaded()
        last = find(end).day if end else max(everything)
        out = []
        for offset in range(days - 1, -1, -1):
            item = everything.get(last - timedelta(days=offset))
            if item is None:
                continue
            model = data.best_model(item)
            out.append({
                "day": item.day.isoformat(), "hours": [iso(t) for t in item.hours],
                "labels_uk": [clock.uk_label(t) for t in item.hours],
                "actual": rounded(item.actual),
                "forecast": quantile_block(item.forecasts[model]) if model else None,
                "model": model, "split": item.split, "wind_ms": rounded(item.wind),
                "solar_mw": rounded(item.solar)})
        return {"days": out}

    @app.get("/api/day/{day}", response_model=schemas.Day)
    def one_day(day: str, model: schemas.ModelId | None = None) -> dict[str, Any]:
        item = find(day)
        chosen = model or data.best_model(item)
        if chosen is None:
            raise fail(404, f"no forecast for {day}")
        known = np.isfinite(item.actual).all()
        mae = {m: round(metrics.mae(item.actual, q[:, MEDIAN]), 3)
               for m, q in item.forecasts.items() if known}
        baseline = median(item, "naive_d1") if "naive_d1" in item.forecasts else item.p_d1
        return {
            "day": day, "hours": [iso(t) for t in item.hours],
            "labels_uk": [clock.uk_label(t) for t in item.hours], "actual": rounded(item.actual),
            "forecasts": {m: quantile_block(q) for m, q in item.forecasts.items()},
            "plan": plan_for(item, median(item, chosen)),
            "baseline_plan": plan_for(item, baseline),
            "perfect_plan": plan_for(item, item.actual) if known else None,
            "mae": mae, "asof": item.asof, "gate_utc": iso(clock.gate_utc(item.day))}

    @app.post("/api/plan", response_model=schemas.BatteryPlan)
    def make_plan(request: schemas.PlanRequest) -> dict[str, Any]:
        item = find(request.day)
        return plan_for(item, median(item, request.model))

    @app.get("/api/live", response_model=schemas.Live)
    def live() -> dict[str, Any]:
        now = clock.now_utc()
        upcoming = clock.next_open_day(now)
        records = []
        for record in data.records():
            score = data.score(record)
            block = record["forecasts"][record["model"]]
            records.append({
                **{k: record[k] for k in ("created_utc", "gate_utc", "seconds_before_gate",
                                          "lead_class", "sha256", "chain_ok", "model")},
                "day": record["delivery_day"], "forecast": block,
                "score": None if score is None else {
                    k: score[k] for k in ("mae", "baseline_mae", "coverage80", "scored_utc")}})
        have = {r["day"] for r in records}
        missed, day = [], date.fromisoformat(data.splits["live_from"])
        while clock.gate_utc(day) <= now:
            if day.isoformat() not in have:
                missed.append({"day": day.isoformat(),
                               "reason": "no forecast was made before the gate"})
            day += timedelta(days=1)
        return {"next_gate_utc": iso(clock.gate_utc(upcoming)),
                "next_delivery_day": upcoming.isoformat(), "now_utc": iso(now),
                "records": records, "missed": missed}

    def report(name: str) -> Any:
        path = data.reports / name
        if not path.exists():
            raise fail(503, f"{name} has not been produced yet")
        return json.loads(path.read_text(encoding="utf-8"))

    @app.get("/api/results", response_model=schemas.Results)
    def results() -> dict[str, Any]:
        body = report("results.json")
        failures = data.reports / "failures.json"  # written by hand from saved runs
        if failures.exists():
            body["failures"] = json.loads(failures.read_text(encoding="utf-8"))
        found = sorted((data.reports / "runs").glob("eval-extra-chronos-*.json"))
        if found:
            saved = json.loads(found[-1].read_text(encoding="utf-8"))
            test = saved["results"]["test"]
            body["extra"] = {
                "label": EXTRA_LABEL, "run_id": saved["run_id"], "period": test["period"],
                "n_days": test["n_days"],
                "rows": [{**row, "run_id": saved["run_id"]} for row in test["rows"]]}
        return body

    @app.get("/api/recent", response_model=schemas.Recent)
    def recent() -> dict[str, Any]:
        return report("recent.json")

    @app.get("/api/drift", response_model=schemas.Drift)
    def drift() -> dict[str, Any]:
        body = report("drift.json")
        log = data.reports / "champion_log.jsonl"
        lines = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
        body["champion_log"] = [json.loads(line) for line in lines if line]
        return body

    @app.post("/api/game/start", response_model=schemas.GameStart)
    def game_start(request: schemas.GameStartRequest | None = None) -> dict[str, Any]:
        started = games.start(request.seed if request else None)
        if started is None:
            raise fail(503, "no test days with forecasts yet")
        return {**started, "battery": asdict(cell)}

    @app.post("/api/game/{game_id}/play", response_model=schemas.PlayResult)
    def game_play(game_id: str, request: schemas.PlayRequest) -> dict[str, Any]:
        game = games.games.get(game_id)
        if game is None:
            raise fail(404, "unknown game")
        if game.played:
            raise fail(409, "this game was already played")
        expected = len(loaded()[game.day].actual)
        if len(request.actions) != expected:
            raise fail(422, f"send exactly {expected} actions")
        return games.play(game, list(request.actions))

    dist = PROJECT / "web" / "dist"
    if (dist / "index.html").exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets", check_dir=False), "assets")

        @app.get("/{path:path}", include_in_schema=False)
        def site(path: str) -> FileResponse:
            if path.startswith("api/"):
                raise fail(404, "unknown route")
            target = (dist / path).resolve()
            inside = target.is_relative_to(dist.resolve()) and target.is_file()
            return FileResponse(target if inside else dist / "index.html")

    return app


app = create_app()
