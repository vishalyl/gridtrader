"""Beat the AI: a hidden test day, the same battery, full-power buy, sell or hold."""
from __future__ import annotations

import random
import secrets
from dataclasses import dataclass
from datetime import date
from typing import Any

import numpy as np

from gridtrader.api.data import AppData, DayData, quantile_block
from gridtrader.battery import Battery, optimise, profit
from gridtrader.data import clock
from gridtrader.models import MEDIAN

MAX_GAMES = 500


@dataclass
class Game:
    day: date
    model: str
    played: bool = False


def settle(plan: dict[str, Any], actual: np.ndarray, cell: Battery) -> dict[str, Any]:
    charge, discharge = np.array(plan["charge_mw"]), np.array(plan["discharge_mw"])
    return {**plan, "profit_gbp": round(profit(charge, discharge, actual, cell), 2)}


def cumulative(plan: dict[str, Any], actual: np.ndarray, cell: Battery) -> list[float]:
    charge, discharge = np.array(plan["charge_mw"]), np.array(plan["discharge_mw"])
    flow = (discharge - charge) * actual - cell.wear_gbp_per_mwh * discharge
    return [round(float(v), 2) for v in np.cumsum(flow)]


def act(actions: list[str], cell: Battery) -> dict[str, Any]:
    """Run the player's blocks through the battery. A block is cut to what still fits."""
    soc, drawn = 0.0, 0.0
    budget = cell.max_cycles * cell.energy_mwh
    charge, discharge, levels, notes = [], [], [], []
    for index, action in enumerate(actions):
        c = d = 0.0
        if action == "buy":
            c = max(0.0, min(cell.power_mw, (cell.energy_mwh - soc) / cell.one_way))
            if c < 1e-6:
                notes.append(f"block {index + 1}: battery full, held")
            elif c < cell.power_mw - 1e-6:
                notes.append(f"block {index + 1}: only {c:.2f} MWh fitted")
        elif action == "sell":
            available = min(soc, budget - drawn) * cell.one_way
            d = max(0.0, min(cell.power_mw, available))
            if d < 1e-6:
                reason = "daily cycle limit reached" if budget - drawn < 1e-6 else "battery empty"
                notes.append(f"block {index + 1}: {reason}, held")
            elif d < cell.power_mw - 1e-6:
                notes.append(f"block {index + 1}: only {d:.2f} MWh available")
        soc += cell.one_way * c - d / cell.one_way
        drawn += d / cell.one_way
        charge.append(round(c, 6))
        discharge.append(round(d, 6))
        levels.append(round(max(soc, 0.0), 6))
    if soc > 1e-6:
        notes.append(f"{soc:.2f} MWh left in the battery earns nothing")
    return {"charge_mw": charge, "discharge_mw": discharge, "soc_mwh": levels, "notes": notes}


class GameBox:
    def __init__(self, data: AppData, cell: Battery) -> None:
        self.data, self.cell = data, cell
        self.games: dict[str, Game] = {}

    def playable(self) -> list[tuple[date, str]]:
        """Test days with every price, a real out-of-sample forecast and a normal length."""
        out = []
        for day, item in sorted(self.data.days().items()):
            model = self.data.best_model(item)
            if (item.split == "test" and model and len(item.actual) == 24
                    and np.isfinite(item.actual).all() and np.isfinite(item.p_d1).all()):
                out.append((day, model))
        return out

    def start(self, seed: int | None) -> dict[str, Any] | None:
        choices = self.playable()
        if not choices:
            return None
        rng = random.Random(seed) if seed is not None else secrets.SystemRandom()
        day, model = choices[rng.randrange(len(choices))]
        item = self.data.days()[day]
        game_id = secrets.token_hex(12)
        while len(self.games) >= MAX_GAMES:
            self.games.pop(next(iter(self.games)))
        self.games[game_id] = Game(day, model)
        labels = [clock.uk_label(t) for t in item.hours]
        return {"game_id": game_id, "hours": labels, "labels_uk": labels,
                "hint": self.hint(item, model)}

    def hint(self, item: DayData, model: str) -> dict[str, Any]:
        def clean(values: np.ndarray) -> list[float]:
            return [round(float(v), 2) if np.isfinite(v) else 0.0 for v in values]

        return {"yesterday": clean(item.p_d1), "forecast": quantile_block(item.forecasts[model]),
                "weekday": item.day.strftime("%A"), "month": item.day.strftime("%B"),
                "wind_ms": clean(item.wind), "solar_mw": clean(item.solar)}

    def play(self, game: Game, actions: list[str]) -> dict[str, Any]:
        item = self.data.days()[game.day]
        actual, cell = item.actual, self.cell
        forecast = item.forecasts[game.model][:, MEDIAN]
        you = act(actions, cell)
        you["expected_profit_gbp"] = round(profit(np.array(you["charge_mw"]),
                                                  np.array(you["discharge_mw"]),
                                                  forecast, cell), 2)
        plans = {"you": settle(you, actual, cell),
                 "ai": settle(optimise(forecast, cell), actual, cell),
                 "baseline": settle(optimise(item.p_d1.astype(float), cell), actual, cell),
                 "perfect": settle(optimise(actual, cell), actual, cell)}
        running = {name: cumulative(plan, actual, cell) for name, plan in plans.items()}
        flow = np.diff(running["you"], prepend=0.0)
        game.played = True
        return {"day": game.day.isoformat(), "actual": [round(float(v), 2) for v in actual],
                **plans, "cumulative": running, "best_hour": int(np.argmax(flow)),
                "worst_hour": int(np.argmin(flow))}
