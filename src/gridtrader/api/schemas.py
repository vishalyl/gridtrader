"""The API contract."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ModelId = Literal["lgbm", "keras", "chronos", "chronos_cov", "blend", "naive_d1", "naive_d7",
                  "naive_mix"]
Split = Literal["train", "validation", "test", "live"]


class Quantiles(BaseModel):
    q05: list[float]
    q10: list[float]
    q25: list[float]
    q50: list[float]
    q75: list[float]
    q90: list[float]
    q95: list[float]


class BatteryPlan(BaseModel):
    charge_mw: list[float]
    discharge_mw: list[float]
    soc_mwh: list[float]
    profit_gbp: float | None
    expected_profit_gbp: float


class Health(BaseModel):
    status: Literal["ok", "degraded"]
    models: list[ModelId]
    data_through: str
    missing: list[str]


class BatteryConfig(BaseModel):
    power_mw: float
    energy_mwh: float
    efficiency: float
    max_cycles: float
    wear_gbp_per_mwh: float


class Splits(BaseModel):
    train: tuple[str, str]
    validation: tuple[str, str]
    test: tuple[str, str]


class Meta(BaseModel):
    market: Literal["GB N2EX day-ahead"] = "GB N2EX day-ahead"
    currency: Literal["GBP"] = "GBP"
    unit: Literal["GBP/MWh"] = "GBP/MWh"
    champion: ModelId
    splits: Splits
    battery: BatteryConfig
    attributions: list[str]
    simulated_money: Literal[True] = True
    price_min: float
    price_max: float


class TerrainDay(BaseModel):
    day: str
    hours: list[str]
    labels_uk: list[str]
    actual: list[float | None]
    forecast: Quantiles | None
    model: ModelId | None
    split: Split
    wind_ms: list[float | None]
    solar_mw: list[float | None]


class Terrain(BaseModel):
    days: list[TerrainDay]


class Day(BaseModel):
    day: str
    hours: list[str]
    labels_uk: list[str]
    actual: list[float | None]
    forecasts: dict[ModelId, Quantiles]
    plan: BatteryPlan
    baseline_plan: BatteryPlan
    perfect_plan: BatteryPlan | None
    mae: dict[ModelId, float]
    asof: dict[str, str]
    gate_utc: str


class Score(BaseModel):
    mae: float
    baseline_mae: float
    coverage80: float
    scored_utc: str


class LiveRecord(BaseModel):
    day: str
    created_utc: str
    gate_utc: str
    seconds_before_gate: int
    lead_class: Literal["standard", "early"]
    sha256: str
    chain_ok: bool
    model: ModelId
    forecast: Quantiles
    score: Score | None


class Missed(BaseModel):
    day: str
    reason: str


class Live(BaseModel):
    next_gate_utc: str
    next_delivery_day: str
    now_utc: str
    records: list[LiveRecord]
    missed: list[Missed]


class ResultRow(BaseModel):
    model: ModelId
    mae: float
    rmse: float
    rmae: float
    pinball: float
    coverage50: float
    coverage80: float
    coverage90: float
    width80: float
    winkler80: float
    mae_ci: tuple[float, float]
    dm_p: float | None
    battery_gbp_per_day: float
    capture: float
    run_id: str


class Monthly(BaseModel):
    month: str
    model: ModelId
    mae: float
    coverage80_raw: float
    coverage80_cal: float


class ByHour(BaseModel):
    hour: int
    model: ModelId
    mae: float


class Failure(BaseModel):
    title: str
    text: str
    run_id: str | None


class Extra(BaseModel):
    """Models run after the final test: shown beside it, never part of it."""

    label: str
    run_id: str
    period: tuple[str, str]
    n_days: int
    rows: list[ResultRow]


class Results(BaseModel):
    period: tuple[str, str]
    n_days: int
    rows: list[ResultRow]
    monthly: list[Monthly]
    by_hour: list[ByHour]
    failures: list[Failure]
    notes: list[str] = []
    extra: Extra | None = None


class DriftFeature(BaseModel):
    name: str
    psi: float
    status: str


class DriftPoint(BaseModel):
    day: str
    mae14: float
    coverage30: float


class ChampionDecision(BaseModel):
    day: str
    champion: ModelId
    challenger: ModelId
    switched: bool
    reason: str


class Drift(BaseModel):
    generated_utc: str
    status: Literal["ok", "warn", "alarm"]
    features: list[DriftFeature]
    series: list[DriftPoint]
    champion_log: list[ChampionDecision]


class RecentScores(BaseModel):
    days: int
    price_mean: float
    bias_lgbm: float
    mae_lgbm: float
    mae_naive_d1: float
    mae_naive_d7: float
    mae_naive_mix: float
    mae_model: float  # the champion


class Recent(BaseModel):
    """The latest settled days of the test period, model against the naive forecasts."""

    model: ModelId  # the champion
    window: tuple[str, str]
    all: RecentScores
    by_month: dict[str, RecentScores]
    method: str
    run_id: str


class PlanRequest(BaseModel):
    day: str
    model: ModelId


class GameStartRequest(BaseModel):
    seed: int | None = None


class Hint(BaseModel):
    yesterday: list[float]
    forecast: Quantiles
    weekday: str
    month: str
    wind_ms: list[float]
    solar_mw: list[float]


class GameStart(BaseModel):
    game_id: str
    hours: list[str] = Field(description="Time-of-day labels only: a date would give the day away")
    labels_uk: list[str]
    hint: Hint
    battery: BatteryConfig


class PlayRequest(BaseModel):
    actions: list[Literal["buy", "sell", "hold"]]


class YourPlan(BatteryPlan):
    notes: list[str]


class Cumulative(BaseModel):
    you: list[float]
    ai: list[float]
    baseline: list[float]
    perfect: list[float]


class PlayResult(BaseModel):
    day: str
    actual: list[float]
    you: YourPlan
    ai: BatteryPlan
    baseline: BatteryPlan
    perfect: BatteryPlan
    cumulative: Cumulative
    best_hour: int
    worst_hour: int
