from datetime import date, timedelta

import numpy as np

from gridtrader import calibrate
from gridtrader.models import QUANTILES


def test_correction_is_the_finite_sample_quantile():
    actual = np.arange(10.0)
    zeros = np.zeros(10)
    # scores are 0..9; rank ceil(11 * 0.8) = 9 -> 8
    assert calibrate.correction(zeros, zeros, actual, 0.2) == 8.0


def test_intervals_never_cross_even_when_narrowed():
    q = np.array([[0.0, 1, 2, 3, 4, 5, 6]])
    out = calibrate.apply(q, {0.5: -5.0, 0.2: -5.0, 0.1: -0.5})
    assert np.all(np.diff(out, axis=1) >= 0)
    assert out[0, 3] == 3


def test_window_ends_the_day_before():
    days = np.repeat([np.datetime64(date(2026, 1, 1) + timedelta(days=i)) for i in range(40)], 24)
    hours = np.tile(np.arange(24), 40)
    q = np.tile(np.array(QUANTILES) * 10, (len(days), 1))
    actual = np.random.default_rng(0).uniform(0, 10, len(days))
    target = date(2026, 2, 9)
    first = calibrate.calibrate_days(q, actual, days, hours, [target])
    actual[days >= np.datetime64(target)] = 1e6
    second = calibrate.calibrate_days(q, actual, days, hours, [target])
    assert np.array_equal(first, second)
    assert not np.array_equal(first, q)


def test_correction_matches_mapie_on_fixed_data():
    from mapie.regression import ConformalizedQuantileRegressor
    from sklearn.base import BaseEstimator, RegressorMixin

    class Fixed(RegressorMixin, BaseEstimator):
        def __init__(self, offset=0.0):
            self.offset = offset

        def fit(self, x, y):
            return self

        def predict(self, x):
            return x[:, 0] + self.offset

        def __sklearn_is_fitted__(self):
            return True

    rng = np.random.default_rng(7)
    x = rng.uniform(0, 10, (199, 1))
    y = x[:, 0] + rng.normal(0, 2, 199)
    for level in (0.5, 0.8, 0.9):
        mapie = ConformalizedQuantileRegressor(
            [Fixed(-1.0), Fixed(1.0), Fixed(0.0)], confidence_level=level, prefit=True)
        mapie.conformalize(x, y)
        _, interval = mapie.predict_interval(x[:5], symmetric_correction=True)
        shift = calibrate.correction(x[:, 0] - 1, x[:, 0] + 1, y, 1 - level)
        assert np.allclose(interval[:, 0, 0], x[:5, 0] - 1 - shift)
        assert np.allclose(interval[:, 1, 0], x[:5, 0] + 1 + shift)
