// The API contract. Keep in step with contracts/.
export type ModelId = "lgbm" | "keras" | "chronos" | "chronos_cov" | "blend" | "naive_d1" | "naive_d7" | "naive_mix";
export interface Quantiles {
  q05: number[]; q10: number[]; q25: number[]; q50: number[]; q75: number[]; q90: number[]; q95: number[];
}
export interface BatteryPlan {
  charge_mw: number[]; discharge_mw: number[]; soc_mwh: number[];
  profit_gbp: number | null; expected_profit_gbp: number;
}
export interface BatteryParams {
  power_mw: number; energy_mwh: number; efficiency: number; max_cycles: number; wear_gbp_per_mwh: number;
}
export interface Health { status: "ok" | "degraded"; models: ModelId[]; data_through: string; missing: string[] }
export interface Meta {
  market: string; currency: string; unit: string; champion: ModelId;
  splits: { train: [string, string]; validation: [string, string]; test: [string, string] };
  battery: BatteryParams; attributions: string[]; simulated_money: true; price_min: number; price_max: number;
  /** Set only by the development fixture server. The real API never sends it. */
  test_data?: boolean;
}
export type Split = "train" | "validation" | "test" | "live";
export interface TerrainDay {
  day: string; hours: string[]; labels_uk: string[]; actual: (number | null)[];
  forecast: Quantiles | null; model: ModelId | null; split: Split;
  wind_ms: (number | null)[]; solar_mw: (number | null)[];
}
export interface Terrain { days: TerrainDay[] }
export interface DayDetail {
  day: string; hours: string[]; labels_uk: string[]; actual: (number | null)[];
  forecasts: Partial<Record<ModelId, Quantiles>>;
  plan: BatteryPlan; baseline_plan: BatteryPlan; perfect_plan: BatteryPlan | null;
  mae: Partial<Record<ModelId, number>>; asof: Record<string, string>; gate_utc: string;
}
export interface LiveScore { mae: number; baseline_mae: number; coverage80: number; scored_utc: string }
export interface LiveRecord {
  day: string; created_utc: string; gate_utc: string; seconds_before_gate: number;
  lead_class: "standard" | "early"; sha256: string; chain_ok: boolean; model: ModelId;
  forecast: Quantiles; score: LiveScore | null;
}
export interface Live {
  next_gate_utc: string; next_delivery_day: string; now_utc: string;
  records: LiveRecord[]; missed: { day: string; reason: string }[];
}
export interface ResultRow {
  model: ModelId; mae: number; rmse: number; rmae: number; pinball: number;
  coverage50: number; coverage80: number; coverage90: number; width80: number; winkler80: number;
  mae_ci: [number, number]; dm_p: number | null; battery_gbp_per_day: number; capture: number; run_id: string;
}
export interface ExtraRun { label: string; run_id: string; period: [string, string]; n_days: number; rows: ResultRow[] }
export interface Results {
  extra?: ExtraRun | null;
  notes?: string[];
  champion?: ModelId;
  period: [string, string]; n_days: number; rows: ResultRow[];
  monthly: { month: string; model: ModelId; mae: number; coverage80_raw: number; coverage80_cal: number }[];
  by_hour: { hour: number; model: ModelId; mae: number }[];
  failures: { title: string; text: string; run_id: string | null }[];
}
export interface Drift {
  generated_utc: string; status: "ok" | "warn" | "alarm";
  features: { name: string; psi: number; status: string }[];
  series: { day: string; mae14: number; coverage30: number }[];
  champion_log: { day: string; champion: ModelId; challenger: ModelId; switched: boolean; reason: string }[];
}
export type Action = "buy" | "sell" | "hold";
export interface GameStart {
  game_id: string; hours: string[]; labels_uk: string[];
  hint: { yesterday: number[]; forecast: Quantiles; weekday: string; month: string; wind_ms: number[]; solar_mw: number[] };
  battery: BatteryParams;
}
export interface GameResult {
  day: string; actual: number[];
  you: BatteryPlan & { notes: string[] }; ai: BatteryPlan; baseline: BatteryPlan; perfect: BatteryPlan;
  cumulative: { you: number[]; ai: number[]; baseline: number[]; perfect: number[] };
  best_hour: number; worst_hour: number;
}

export interface RecentScores {
  days: number; price_mean: number; bias_lgbm: number; mae_lgbm: number; mae_naive_d1: number;
  /** the model the app names, over the same days */
  mae_model: number;
}

export interface Recent {
  model: ModelId;
  window: [string, string];
  all: RecentScores;
  by_month: Record<string, RecentScores>;
}
