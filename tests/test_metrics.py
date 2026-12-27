import numpy as np
from sklearn.metrics import mean_absolute_error, mean_pinball_loss

from gridtrader import metrics


def test_hand_worked():
    y, f = np.array([1.0, 2.0, 3.0]), np.array([1.0, 3.0, 5.0])
    assert metrics.mae(y, f) == 1.0
    assert np.isclose(metrics.rmse(y, f), np.sqrt(5 / 3))
    assert metrics.rmae(y, f, y + 2) == 0.5
    assert metrics.coverage(y, y - 1, f) == 1.0
    assert np.isclose(metrics.coverage(y, y - 1, np.array([1.0, 1.5, 4.0])), 2 / 3)
    assert np.isclose(metrics.winkler(np.array([5.0]), np.array([1.0]), np.array([4.0]), 0.2), 13)


def test_against_scikit_learn():
    rng = np.random.default_rng(1)
    y, f = rng.normal(size=500), rng.normal(size=500)
    assert abs(metrics.mae(y, f) - mean_absolute_error(y, f)) < 1e-12
    for alpha in (0.05, 0.5, 0.9):
        assert abs(metrics.pinball(y, f, alpha) - mean_pinball_loss(y, f, alpha=alpha)) < 1e-12


def test_normal_quantile_pinball_matches_closed_form():
    y = np.random.default_rng(2).standard_normal(2_000_000)
    z = 1.2815515655446004
    assert abs(metrics.pinball(y, np.full_like(y, z), 0.9)
               - np.exp(-z * z / 2) / np.sqrt(2 * np.pi)) < 5e-4


def test_diebold_mariano_against_direct_formula():
    rng = np.random.default_rng(3)
    a, b = rng.uniform(5, 10, 100), rng.uniform(6, 11, 100)
    d = a - b
    stat, p = metrics.diebold_mariano(a, b, lags=0)
    assert np.isclose(stat, d.mean() / np.sqrt(d.var() / len(d)))
    assert 0 <= p < 0.05


def test_bootstrap_brackets_the_mean():
    daily = np.random.default_rng(4).normal(10, 2, 200)
    low, high = metrics.bootstrap_ci(daily, np.full(200, 24.0))
    assert low < daily.mean() < high
