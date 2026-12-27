"""Simulated battery, planned with a small mixed-integer programme (HiGHS). Not real money.

Price taker, no fees, no balancing exposure, every bid filled.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import highspy
import numpy as np
import yaml

from gridtrader.paths import CONFIGS


@dataclass(frozen=True)
class Battery:
    power_mw: float = 1.0
    energy_mwh: float = 2.0
    efficiency: float = 0.88
    max_cycles: float = 1.5
    wear_gbp_per_mwh: float = 5.0

    @property
    def one_way(self) -> float:
        return math.sqrt(self.efficiency)


def load_battery() -> Battery:
    return Battery(**yaml.safe_load((CONFIGS / "battery.yaml").read_text(encoding="utf-8")))


def profit(charge: np.ndarray, discharge: np.ndarray, prices: np.ndarray,
           battery: Battery) -> float:
    """GBP from one-hour steps: sales minus purchases minus wear."""
    return float(np.sum(discharge * prices - charge * prices
                        - battery.wear_gbp_per_mwh * discharge))


def optimise(prices: np.ndarray, battery: Battery) -> dict[str, object]:
    """Best plan for these prices: starts empty, ends empty, one of charge or discharge per hour."""
    n = len(prices)
    model = highspy.Highs()
    model.silent()
    model.setOptionValue("threads", 1)
    model.setOptionValue("mip_rel_gap", 0.0)
    charge = [model.addVariable(0, battery.power_mw) for _ in range(n)]
    discharge = [model.addVariable(0, battery.power_mw) for _ in range(n)]
    soc = [model.addVariable(0, battery.energy_mwh) for _ in range(n)]
    mode = [model.addBinary() for _ in range(n)]
    eta = battery.one_way
    for t in range(n):
        before = soc[t - 1] if t else 0.0
        model.addConstr(soc[t] == before + eta * charge[t] - (1 / eta) * discharge[t])
        model.addConstr(charge[t] <= battery.power_mw * mode[t])
        model.addConstr(discharge[t] + battery.power_mw * mode[t] <= battery.power_mw)
    model.addConstr(soc[n - 1] <= 0)  # it must end empty (it cannot go below zero)
    model.addConstr(sum((1 / eta) * d for d in discharge)  # type: ignore[arg-type]
                    <= battery.max_cycles * battery.energy_mwh)
    objective = sum(float(p) * discharge[t] - float(p) * charge[t]
                    - battery.wear_gbp_per_mwh * discharge[t] for t, p in enumerate(prices))
    model.maximize(objective)
    if model.getModelStatus() != highspy.HighsModelStatus.kOptimal:
        raise RuntimeError(f"battery optimiser failed: {model.getModelStatus()}")

    def values(variables: list) -> np.ndarray:
        return np.round(np.array(model.vals(variables), dtype=float), 6) + 0.0

    c, d = values(charge), values(discharge)
    return {"charge_mw": c.tolist(), "discharge_mw": d.tolist(), "soc_mwh": values(soc).tolist(),
            "expected_profit_gbp": round(profit(c, d, np.asarray(prices, float), battery), 2)}
