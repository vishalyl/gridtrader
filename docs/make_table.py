"""Write the results table into docs/RESULTS.md from the saved runs: python docs/make_table.py

Uses the newest run of the best period available: test, else validation, else preview
(the preview also covers the validation period). Nothing is typed by hand.
"""
from __future__ import annotations

import json
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
RUNS = PROJECT / "reports" / "runs"
START, END = "<!-- results:start -->", "<!-- results:end -->"
MODELS = (
    ("lgbm", "LightGBM quantiles"),
    ("keras", "Keras sequence model"),
    ("blend", "Blend of LightGBM and Keras"),
    ("naive_d1", "Baseline: same hour yesterday"),
    ("naive_d7", "Baseline: same hour last week"),
    ("naive_mix", "Baseline: yesterday or last week by weekday"),
)
EXTRAS = (("chronos", "Chronos-3 zero-shot"),
          ("chronos_cov", "Chronos-3 with weather and grid forecasts"))
MISSING = "not run yet"


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def latest_eval() -> tuple[str, dict] | None:
    """(kind, record) of the run the table and the notebook show."""
    for kind in ("test", "validation", "preview"):
        found = sorted(RUNS.glob(f"eval-{kind}-*.json"))
        if found:
            return kind, load(found[-1])
    return None


def lgbm_settings(record: dict) -> str | None:
    """The settings run behind the LightGBM forecasts that existed when `record` was made."""
    walks = [load(p) for p in RUNS.glob("lgbm-walkforward-*.json")]
    before = [w for w in walks if w["time_utc"] <= record["time_utc"]]
    return max(before, key=lambda w: w["time_utc"])["config"]["run_id"] if before else None


def champion() -> str:
    path = PROJECT / "reports" / "champion.json"
    return load(path)["champion"] if path.exists() else ""


def table() -> str:
    found = latest_eval()
    rows = {r["model"]: r for r in found[1]["results"]["rows"]} if found else {}
    lines = []
    if not found:
        lines.append("**No evaluation has been run yet.**")
    else:
        kind, record = found
        first, last = record["results"]["period"]
        days = record["results"]["n_days"]
        if kind == "test":
            lines.append(f"**Test period {first} to {last} ({days} days).** Settings and the "
                         "champion were chosen on the validation period, not on these days.")
        else:
            lines.append(f"**Validation period {first} to {last} ({days} days). The test period "
                         "has not been scored in this table.** Settings were chosen on these days, "
                         "so expect the test to be worse.")
    lines += ["", "| Model | MAE, GBP/MWh (95% interval) | rMAE | Pinball loss | 80% range holds "
              "| Simulated battery, GBP/day |", "|---|---|---|---|---|---|"]
    for key, label in MODELS:
        if key == champion():
            label = f"**{label} (headline, chosen on validation)**"
        r = rows.get(key)
        if r is None:
            lines.append(f"| {label} | {MISSING} | | | | |")
            continue
        low, high = r["mae_ci"]
        lines.append(f"| {label} | {r['mae']:.2f} ({low:.2f} to {high:.2f}) | {r['rmae']:.3f} | "
                     f"{r['pinball']:.3f} | {r['coverage80']:.1%} | {r['battery_gbp_per_day']:.1f} |")
    if found:
        record = found[1]
        lines += ["", "Lower is better for MAE, rMAE and pinball loss. rMAE is MAE divided by the "
                  "MAE of \"same hour yesterday\". The 80% range should hold 80% of the time. "
                  "The battery money is simulated.",
                  "", f"Run: `reports/runs/{record['run_id']}.json`. LightGBM forecasts use the "
                  f"settings of `{lgbm_settings(record)}`."]
    return "\n".join(lines + extra_block())


def extra_block() -> list[str]:
    """Models run after the final test, kept in their own table."""
    found = sorted(RUNS.glob("eval-extra-chronos-*.json"))
    if not found:
        return []
    record = load(found[-1])
    res = record["results"]
    lines = ["", f"**Extra, not part of the final test.** {res['label']}", "",
             "| Model | Test MAE (95% interval) | rMAE | Pinball loss | 80% range holds "
             "| Validation pinball loss |", "|---|---|---|---|---|---|"]
    for key, label in EXTRAS:
        r = next(x for x in res["test"]["rows"] if x["model"] == key)
        v = next(x for x in res["validation"]["rows"] if x["model"] == key)
        low, high = r["mae_ci"]
        lines.append(f"| {label} | {r['mae']:.2f} ({low:.2f} to {high:.2f}) | {r['rmae']:.3f} | "
                     f"{r['pinball']:.3f} | {r['coverage80']:.1%} | {v['pinball']:.3f} |")
    return [*lines, "", "Model card: trained on data up to 2025-01-15, before the test period "
            "(not checked by us).", "", f"Run: `reports/runs/{record['run_id']}.json`."]


def recent_block() -> str:
    """The headline model and LightGBM against "yesterday" on the latest weeks."""
    found = sorted(RUNS.glob("diagnose-recent-*.json"))
    if not found:
        return f"Latest weeks: {MISSING}."
    record = load(found[-1])
    res = record["results"]
    name = dict(MODELS)[res["model"]]
    lines = [f"A separate look at {res['window'][0]} to {res['window'][1]} (inside the test "
             "period, monthly refits, settings unchanged):", "",
             f"| Month | Days | {name} MAE | LightGBM MAE | Same hour yesterday MAE |",
             "|---|---|---|---|---|"]
    for month, r in [*sorted(res["by_month"].items()), ("All", res["all"])]:
        lines.append(f"| {month} | {r['days']} | {r['mae_model']:.2f} | {r['mae_lgbm']:.2f} | "
                     f"{r['mae_naive_d1']:.2f} |")
    lines += ["", f"Run: `reports/runs/{record['run_id']}.json`."]
    return "\n".join(lines)


def main() -> None:
    readme = PROJECT / "docs/RESULTS.md"
    text = readme.read_text(encoding="utf-8")
    head, rest = text.split(START, 1)
    tail = rest.split(END, 1)[1]
    text = f"{head}{START}\n{table()}\n{END}{tail}"
    head, rest = text.split("<!-- recent:start -->", 1)
    tail = rest.split("<!-- recent:end -->", 1)[1]
    text = f"{head}<!-- recent:start -->\n{recent_block()}\n<!-- recent:end -->{tail}"
    readme.write_text(text, encoding="utf-8", newline="\n")
    print("docs/RESULTS.md updated")


if __name__ == "__main__":
    main()
