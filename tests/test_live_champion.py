"""The live record names the champion as primary, and says so when it has to use another model."""
from datetime import date

import numpy as np
import pytest

from conftest import make_store
from gridtrader.data import clock
from gridtrader.live import forecast

DAY = date(2026, 3, 10)


def fake_predict(models):
    def predict(store, day, use_lgbm=True):
        q = np.tile(np.arange(7.0) + 50, (len(clock.delivery_hours(day)), 1))
        asof = dict.fromkeys(("asof_price", "asof_weather", "asof_embedded", "asof_demand"))
        return {"quantiles": dict.fromkeys(models, q), "raw": {}, "notes": [], "versions": {},
                "feature_hash": "x", "missing_features": [], **asof}

    return predict


@pytest.mark.parametrize(("models", "primary"), [(["naive_mix", "lgbm", "blend"], "blend"),
                                                 (["naive_mix", "lgbm"], "lgbm")])
def test_primary_model_is_the_champion_or_a_declared_fallback(monkeypatch, models, primary):
    monkeypatch.setattr(forecast, "champion_model", lambda: "blend")
    monkeypatch.setattr(forecast, "predict", fake_predict(models))
    monkeypatch.setattr(forecast, "require_open", lambda day: clock.gate_utc(day))
    record = forecast.make_record(DAY, make_store(), "header")
    assert record["model"] == primary
    assert any("champion blend was not available" in n for n in record["lacked"]) == (
        primary != "blend")
