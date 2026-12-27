from itertools import product

import numpy as np

from gridtrader.battery import Battery, optimise, profit

CELL = Battery()


def brute_force(prices, cell):
    """Full-power or idle steps only, on a battery whose sizes make that exact."""
    best = 0.0
    for actions in product((-1, 0, 1), repeat=len(prices)):
        soc, ok = 0.0, True
        for a in actions:
            soc += 1.0 if a == 1 else -1.0 if a == -1 else 0.0
            ok &= 0 <= soc <= cell.energy_mwh
        if not ok or soc != 0 or sum(a == -1 for a in actions) > cell.max_cycles * cell.energy_mwh:
            continue
        a = np.array(actions)
        best = max(best, profit((a == 1) * 1.0, (a == -1) * 1.0, prices, cell))
    return best


def test_matches_brute_force_on_six_hours():
    cell = Battery(efficiency=1.0, energy_mwh=2.0, wear_gbp_per_mwh=5.0)
    for seed in range(5):
        prices = np.random.default_rng(seed).uniform(-20, 150, 6)
        assert np.isclose(optimise(prices, cell)["expected_profit_gbp"],
                          brute_force(prices, cell), atol=0.01)


def test_physical_limits_with_negative_prices():
    prices = np.array([-50, -40, 10, 120, 90, -30, 60, 200, 5, 80] * 2 + [1, 2, 3, 4], float)
    plan = optimise(prices, CELL)
    c, d, soc = (np.array(plan[k]) for k in ("charge_mw", "discharge_mw", "soc_mwh"))
    assert np.all((c >= 0) & (c <= 1 + 1e-6) & (d >= 0) & (d <= 1 + 1e-6))
    assert np.all((c < 1e-6) | (d < 1e-6))
    assert np.all((soc >= -1e-6) & (soc <= CELL.energy_mwh + 1e-6)) and abs(soc[-1]) < 1e-6
    assert np.allclose(np.diff(soc, prepend=0), CELL.one_way * c - d / CELL.one_way, atol=1e-5)
    assert d.sum() / CELL.one_way <= CELL.max_cycles * CELL.energy_mwh + 1e-5
