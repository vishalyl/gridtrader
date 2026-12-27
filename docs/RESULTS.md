# Results in detail

Every morning Britain holds an auction that sets the electricity price for each hour of the next
day. GridTrader forecasts those prices, with a likely range, before the auction closes, and then
plans when an imaginary battery should buy and sell. **The battery money is simulated.**

On the test period the headline model missed the real price by 19.38 GBP/MWh on average; copying
the day before missed by 27.82. **Part of that test period had been looked at before the final
run, so it is not fully unseen** (details under "What failed or changed").

Supported by National Energy SO Open Data. Weather data by Open-Meteo.com.

Commit ids in the run files refer to the private history this project was built in.

## Results

<!-- results:start -->
**Test period 2026-07-01 to 2026-12-23 (176 days).** Settings and the champion were chosen on the validation period, not on these days.

| Model | MAE, GBP/MWh (95% interval) | rMAE | Pinball loss | 80% range holds | Simulated battery, GBP/day |
|---|---|---|---|---|---|
| LightGBM quantiles | 21.91 (19.35 to 24.77) | 0.788 | 6.581 | 78.3% | 127.9 |
| Keras sequence model | 18.57 (16.66 to 20.79) | 0.668 | 5.554 | 77.2% | 130.2 |
| **Blend of LightGBM and Keras (headline, chosen on validation)** | 19.38 (17.25 to 21.72) | 0.697 | 5.716 | 81.0% | 130.9 |
| Baseline: same hour yesterday | 27.82 (24.48 to 31.64) | 1.000 | 9.419 | 75.1% | 112.8 |
| Baseline: same hour last week | 39.39 (34.36 to 44.88) | 1.416 | 13.157 | 72.3% | 112.2 |
| Baseline: yesterday or last week by weekday | 32.59 (28.01 to 37.43) | 1.171 | 11.235 | 72.7% | 115.6 |

Lower is better for MAE, rMAE and pinball loss. rMAE is MAE divided by the MAE of "same hour yesterday". The 80% range should hold 80% of the time. The battery money is simulated.

Run: `reports/runs/eval-test-20261224T101813Z.json`. LightGBM forecasts use the settings of `lgbm-tune-20261224T090551Z`.

**Extra, not part of the final test.** Added after the final test was run and seen. Not part of the choice of the headline model, which is unchanged.

| Model | Test MAE (95% interval) | rMAE | Pinball loss | 80% range holds | Validation pinball loss |
|---|---|---|---|---|---|
| Chronos-3 zero-shot | 18.34 (16.12 to 20.86) | 0.659 | 5.795 | 79.2% | 4.381 |
| Chronos-3 with weather and grid forecasts | 13.78 (12.22 to 15.80) | 0.495 | 4.219 | 79.8% | 3.004 |

Model card: trained on data up to 2025-01-15, before the test period (not checked by us).

Run: `reports/runs/eval-extra-chronos-20261224T184908Z.json`.
<!-- results:end -->

**How the headline model is chosen** (rule committed before the final test): lowest mean pinball
loss on the monthly walk-forward forecasts of the validation period. Validation scores flatter
the trained models, because LightGBM's settings and boosting rounds and Keras's settings and
epoch count were chosen on those same days (early stopping). Chronos-3 has nothing tuned and had
not been run when the choice was made. Compare
models on the test table.

`python docs/make_table.py` rewrites this table from `reports/runs/`. A public project reports
results for India's IEX market; that is another market and period, so it is not in the table.

## How it works

```mermaid
flowchart LR
  P[NESO: past auction prices] --> F
  W[Open-Meteo: weather forecast as issued] --> F
  G[NESO: wind, solar and demand forecasts] --> F
  F["Features: only what was issued by 06:59 UTC the day before"] --> M[Models: 7 quantiles per hour]
  B[Simple baselines] --> C
  M --> C[Range calibration on the previous 60 days]
  C --> O[Battery plan, simulated]
  C --> L[Live record: hashed and committed before the gate]
  C --> A[API and web app, port 8102]
```

Splits were fixed before training (`configs/splits.yaml`): train 2024-11-14 to 2026-02-28,
validation 2026-03-01 to 2026-06-30, test 2026-07-01 to 2026-12-23. The test covers a summer, an
autumn and an early winter, and no spring. `tests/test_leakage.py` overwrites everything issued
after the cut-off with nonsense and requires the features to stay identical.

## Live record

Forecasts written before the auction closed (`live/records/`, chain in `live/ledger.jsonl`, scores
in `live/scores/`). A record file is never changed.

| Delivery day | Written (UTC) | Before the gate | Forecast used | State |
|---|---|---|---|---|
| 2026-12-25 | 2026-12-24 08:30:21 | 4778 s | LightGBM, default settings | scored: MAE 11.51, "same hour yesterday" 37.20 |
| 2026-12-26 | 2026-12-24 18:48:22 (25 Dec 00:18 India time) | 54097 s | blend (the champion), early record | scored: MAE 34.60, "same hour yesterday" 46.77 |

There is no forecast for 27 December: the attempts on 26 December did not finish before the auction closed, so that day stays missed.

The 80% range held all 24 hours on 25 December and only 15 of 24 on 26 December. Two days say
nothing about skill.

SHA-256 of the records:

* 25 December: `8f9dc5175bd5052c35b2be1043caf0246414ba07519fd6e33847495bf34a32da`
* 26 December: `d62bed4c490c26ae8a6e0a7c346b7dacde86412a1b7528e2caf1e7b9d4066c47`

The 26 December record is **early**: it was written before the usual cut-off (06:59 UTC on 25
December), so it used the weather run of 24 December 00:00 UTC and the grid forecasts that
existed that evening. Its Keras fit ran on the GPU by mistake (the job meant to stay on the CPU;
fixed afterwards), so it may not reproduce to the last decimal.

**This is evidence, not proof.** The times come from this PC's clock and a local git commit that is not part of this repository (each
record also stores the date header of a NESO server reply). Git dates can be set by hand, and
nothing was published at the time.

    .venv/Scripts/python.exe -m gridtrader.live verify     # check hashes and the chain
    .venv/Scripts/python.exe -m gridtrader.live score      # once the prices are out

A forecast for a day can only be written on the day before, between about 13:45 and 15:20 India time
(the gate is 09:50 UTC); after that the tool refuses. For example, for 28 December:

    .venv/Scripts/python.exe -m gridtrader.live forecast --day 2026-12-28

## Monitoring

`reports/drift.json` compares recent inputs and errors with the training period (status: warn,
see below). `reports/champion_log.jsonl` replays the weekly champion/challenger rule over the
test period: it would have moved between the blend and Keras alone several times. That is a
demonstration only; the headline stays the model chosen before the test.

## Limits

* No gas or carbon prices (no clearly licensed free source was found). Recent power prices have
  to carry the price level.
* Training holds only one earlier Christmas.
* The calibrated range has no strict guarantee: prices drift, so its real coverage is measured
  and reported instead.
* The battery takes the price as given, pays no fees and always gets its trades. It is not a
  trading result.
* The weather is one model (ECMWF) at six points.

## What failed or changed

**A ready-made model did better than the headline.** Chronos-3 with weather and grid forecasts,
run after the final test as an extra, scored MAE 13.78 on the same hours against 19.38. The
headline was not switched: that run came after the test had been seen. According to the model card, Chronos-3 was trained on data up to 15
January 2025 and has seen nothing later, so not the test prices (July to December 2026); its
training sources include Elexon and NESO, two British sources, from before that date. We did not
check this ourselves. The card gives no release date; the model repository was created on 30
November 2026 and Amazon's announcement is dated 4 December 2026. It is the first thing to
try next, on new days.

**In the latest weeks the model has been much less useful** than the main table suggests: prices
moved to a level far from training. In the last six days of October "same hour yesterday" was better,
and over the last 59 days the lead was about 10% instead of 30%.

**Part of the test period was seen before the final test run.** The preview export served
forecasts for test days, `reports/drift.json` used their errors, and the look below scored 26
October to 23 December. Nothing was tuned on those days: settings were chosen on 1 March to 30
June only. Read the test table with that in mind.

<!-- recent:start -->
A separate look at 2026-10-26 to 2026-12-23 (inside the test period, monthly refits, settings unchanged):

| Month | Days | Blend of LightGBM and Keras MAE | LightGBM MAE | Same hour yesterday MAE |
|---|---|---|---|---|
| 2026-10 | 6 | 45.66 | 53.48 | 44.23 |
| 2026-11 | 30 | 20.13 | 22.17 | 21.19 |
| 2026-12 | 23 | 27.02 | 28.92 | 33.36 |
| All | 59 | 25.41 | 27.99 | 28.27 |

Run: `reports/runs/diagnose-recent-20261224T101939Z.json`.
<!-- recent:end -->

* India's IEX market, the original target, forbids downloading without permission. Britain is
  used instead; `adapters/iex.py` can read a file that you obtain with permission.
* The demand forecast archive stores many dates with day and month swapped. They had to be
  repaired row by row (see `DATA.md`).
* The first live record was written before the settings search had finished and used LightGBM
  alone; the live path now produces the blend.
* Before calibration the LightGBM ranges are too narrow (see the notebook).
* The drift check raises alarms on many price features: the latest month's price level is far
  from the training period's.
