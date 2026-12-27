# Data

Credit lines, shown in the app and required where the data is shown:

* **Supported by National Energy SO Open Data.**
* **Weather data by Open-Meteo.com.**

Raw downloads live in `data/`, which git ignores (71 MB on 2026-12-24). Raw prices
are never committed.

## Sources and licences

| Data | Source | Licence | Used for |
|---|---|---|---|
| N2EX day-ahead auction prices, Great Britain, hourly, GBP/MWh, from 2021-09-20 (46,105 rows when probed) | NESO Data Portal, resource `4f27eea5-7038-4f73-9740-e3e4ad47c26a` | [NESO Open Data Licence](https://www.neso.energy/data-portal/neso-open-licence) | target and price lags |
| Embedded wind and solar forecast, issues made 05:00 to 06:59 UTC, 2024 to 2026 | NESO `embedded-wind-and-solar-forecasts` | NESO Open Data Licence | features |
| Two-day-ahead national demand forecast | NESO, archive `24abd271-…` and current `cda26f27-…` | NESO Open Data Licence | features |
| ECMWF IFS 00 UTC runs from 2024-11-13, six points (772 run files) | [Open-Meteo Single Runs](https://open-meteo.com/en/docs/single-runs-api) | data CC BY 4.0; free API for non-commercial use only ([terms](https://open-meteo.com/en/terms)) | features |
| `amazon/chronos-3-small` weights (311 MB) | Hugging Face | Apache 2.0 per the model card | zero-shot forecasts; kept in the shared cache, not in git |

The licence texts and the Chronos training cut-off (2025-01-15, before the test period) were read
while planning; they were not re-checked while writing this file.

## Splits (delivery days in CET/CEST, `configs/splits.yaml`)

| Part | Days | Use |
|---|---|---|
| Train | 2024-11-14 to 2026-02-28 | fitting |
| Validation | 2026-03-01 to 2026-06-30 | tuning, champion choice, first calibration |
| Test | 2026-07-01 to 2026-12-23 | scored for the final table, never tuned on |
| Live | from 2026-12-25 | append-only record |

The test has no spring. Test-period prices and provisional LightGBM errors already appear in
`reports/drift.json` and `reports/runs/diagnose-recent-*.json`, which were made before the final
test run. The test is therefore not unseen by the builders: any change made after reading these
files must be declared.

## Time rule (no leakage)

A value may be used for delivery day D only if issued at or before 06:59 UTC on D-1, and a price
only if it is for delivery day D-1 or earlier. `tests/test_leakage.py` replaces everything later
with 1,000,000 and requires identical features.

## Known problems

* The NESO licence does not cover "third party rights the Information Provider is not authorised
  to license", and Nord Pool is the original producer of the prices. NESO publishes this set
  explicitly under its open licence, and this project relies on that.
* The demand archive stores many target dates with day and month swapped. Each row is read the way
  that fits its own timestamp (target about two days later); rows fitting neither are dropped.
* The current two-day-ahead demand file has no issue timestamp; the file's upload time is used.
* Weather runs before 2024-11-13 are not used: they are hindcasts of a model cycle that was not
  live then, so a trader never saw them. A newer cycle starts 2026-05-12, inside validation.
* Not used on purpose: the one-day-ahead demand and day-ahead wind forecasts (published after or
  too close to the gate), outturn data (too late), gas and carbon prices (no clearly licensed free
  source found; this is the main limitation).
* **India (IEX):** its terms forbid downloading without authorisation, so nothing was downloaded.
  `adapters/iex.py` only parses a CSV you supply; its test uses a synthetic file.
* A planning-stage probe fetched a Danish price history before its licence exclusion was read; it
  was never stored in this project and is not used.

Rate limits followed by the downloader: NESO at most one request a second; Open-Meteo at most 75
requests a minute.
