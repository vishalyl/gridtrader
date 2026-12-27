import numpy as np

from gridtrader import champion, drift


def test_psi_is_zero_for_the_same_data_and_large_for_a_shift():
    x = np.random.default_rng(0).normal(size=5000)
    assert drift.psi(x, x) < 1e-9
    assert drift.psi(x, x + 1) > drift.PSI_ALARM


def test_challenger_needs_a_clear_and_calibrated_win():
    base = np.random.default_rng(1).uniform(4, 6, 40)
    assert champion.decide(base, base * 0.9, 0.8).switched
    assert not champion.decide(base, base * 0.995, 0.8).switched
    assert not champion.decide(base, base * 0.9, 0.95).switched
    assert not champion.decide(base[:10], base[:10] * 0.5, 0.8).switched
