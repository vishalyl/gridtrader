# GridTrader

By vishalyl

GridTrader forecasts tomorrow's electricity prices in Great Britain, hour by hour, before the daily auction closes. It also plans when a battery should charge and sell. The battery and its money are simulated.

![Dragging through a day of the forecast in the app](docs/demo.webp)

[Watch the full demo video](docs/demo.mp4)

## Results

The test covers 176 days, from 1 July to 23 December 2026. The settings were chosen on earlier days.

| Model | Average error (£/MWh) | Simulated battery (£ per day) |
| --- | --- | --- |
| **LightGBM and Keras blend (main model)** | **19.38** | **130.9** |
| Keras alone | 18.57 | 130.2 |
| LightGBM alone | 21.91 | 127.9 |
| Same hour yesterday (baseline) | 27.82 | 112.8 |

The main model was chosen before the test, which is why it stays the main model even though Keras alone did slightly better. The 80% price range held 81.0% of the time.

## What it does

* Collects past prices, weather forecasts and grid forecasts, using only what was published before each auction.
* Predicts a price and a likely range for each of the 24 hours.
* Turns the forecast into a charging plan with a linear programme.
* Writes live forecasts to a record that shows if anything was changed later.
* Shows it all in a 3D web app where you can play against the model.

## How it is built

| Part | Tools |
| --- | --- |
| Models | LightGBM, Keras with PyTorch, Chronos 3 as an extra comparison |
| Data | Polars, HTTPX |
| Service | FastAPI |
| Web app | React, TypeScript, Three.js |
| Checks | Pytest, mypy, Ruff, and a test that future data cannot leak into the features |

## Run it

You need Python 3.12, Node 24 and [uv](https://docs.astral.sh/uv/).

To see the web app with invented sample data:

```bash
cd web
npm ci
npm run dev:fixture
```

To build everything from the public data, start in the main folder:

```bash
uv sync --extra dl --extra track
uv run python scripts/fetch.py
uv run python scripts/train.py tune --last 2026-12-24
uv run python scripts/backtest.py naive
uv run python scripts/backtest.py lgbm
uv run python scripts/train_keras.py validate
uv run python scripts/train_keras.py walk
uv run python scripts/export_app_data.py validation
uv run python scripts/export_app_data.py test
cd web && npm ci && npm run build && cd ..
uv run python -m uvicorn gridtrader.api.main:app --port 8102
```

Then open http://127.0.0.1:8102. Downloads and models go into the `data` folder, which Git ignores. Run the tests with `uv run python -m pytest`.

## Limits

* In the last 59 days the lead over the baseline shrank from about 30% to about 10%.
* Chronos 3 with weather data scored a lower error of 13.78. I ran it after the final test, so I report it as an extra.
* Part of the test period had been looked at before the final run.
* There are only two scored live days, which says nothing about skill.
* The battery pays no fees and every trade is filled. This is not trading advice.
* The Docker and Kubernetes files have never been used in a real deployment.

[docs/RESULTS.md](docs/RESULTS.md) has every number and what went wrong. [DATA.md](DATA.md) lists the sources and licences.

## Related

[What is a power price forecast worth?](https://vishalyl.github.io/power-forecast-value/) is an interactive study built on these forecasts.

Supported by National Energy SO Open Data. Weather data by [Open-Meteo.com](https://open-meteo.com/).
