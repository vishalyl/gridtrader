from datetime import UTC, date, datetime

import pytest

from gridtrader.data import clock
from gridtrader.live import __main__ as cli
from gridtrader.live import forecast, ledger


def record(day="2026-12-25", created="2026-12-24T08:00:00Z", prev=ledger.GENESIS):
    return {"delivery_day": day, "created_utc": created, "gate_utc": "2026-12-24T09:50:00Z",
            "prev_hash": prev, "model": "naive_mix"}


def test_chain_verifies_and_never_overwrites(tmp_path):
    _, first = ledger.append(tmp_path, record())
    ledger.append(tmp_path, record(created="2026-12-24T08:05:00Z", prev=first))
    assert ledger.verify(tmp_path) == []
    with pytest.raises(RuntimeError):
        ledger.append(tmp_path, record(created="2026-12-24T08:06:00Z"))


def test_one_changed_byte_fails_verify(tmp_path):
    path, _ = ledger.append(tmp_path, record())
    data = bytearray(path.read_bytes())
    data[data.index(b"naive")] ^= 1
    path.write_bytes(bytes(data))
    assert any("was changed" in p for p in ledger.verify(tmp_path))


def test_removed_record_fails_verify(tmp_path):
    path, _ = ledger.append(tmp_path, record())
    path.unlink()
    assert any("missing" in p for p in ledger.verify(tmp_path))


@pytest.mark.parametrize("now", [datetime(2026, 12, 24, 9, 50, tzinfo=UTC),
                                 datetime(2026, 12, 24, 15, 0, tzinfo=UTC)])
def test_late_forecast_exits_3_and_writes_nothing(tmp_path, monkeypatch, capsys, now):
    monkeypatch.setattr(clock, "now_utc", lambda: now)
    monkeypatch.setattr(forecast, "LIVE", tmp_path)
    monkeypatch.setattr(forecast, "refresh", lambda day: pytest.fail("fetched after the gate"))
    assert cli.main(["forecast", "--day", "2026-12-25"]) == 3
    assert list(tmp_path.iterdir()) == []
    assert "Nothing was written" in capsys.readouterr().err


def test_gate_passing_while_working_writes_nothing(tmp_path, monkeypatch):
    times = iter([datetime(2026, 12, 24, 9, 40, tzinfo=UTC)] * 2)
    monkeypatch.setattr(clock, "now_utc",
                        lambda: next(times, datetime(2026, 12, 24, 9, 51, tzinfo=UTC)))
    monkeypatch.setattr(forecast, "LIVE", tmp_path)
    monkeypatch.setattr(forecast, "refresh", lambda day: "header")
    monkeypatch.setattr(forecast, "load_store", lambda raw: None)
    monkeypatch.setattr(forecast, "make_record", lambda *a: record())
    with pytest.raises(forecast.Refused):
        forecast.run(date(2026, 12, 25))
    assert list(tmp_path.iterdir()) == []


def test_there_is_no_override_flag():
    with pytest.raises(SystemExit):
        cli.main(["forecast", "--force"])


def test_scoring_uses_every_model_in_the_record():
    import numpy as np

    from conftest import make_store
    from gridtrader.live import score
    from gridtrader.models import QUANTILE_NAMES

    day = date(2026, 3, 10)
    store = make_store()
    actual = store.actuals(day)
    block = {n: [float(v) + i for v in actual] for i, n in enumerate(QUANTILE_NAMES, start=-3)}
    result = score.score_record(
        {"delivery_day": str(day), "model": "lgbm", "sha256": "x",
         "forecasts": {"lgbm": block, "naive_d1": block}}, store)
    assert result["mae"] == 0 and result["coverage80"] == 1 and len(result["actual"]) == 24
    assert set(result["models"]) == {"lgbm", "naive_d1"} and np.isfinite(result["baseline_mae"])
