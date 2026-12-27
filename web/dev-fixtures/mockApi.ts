// Development server only: answers /api with TEST DATA .
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Action, BatteryParams, BatteryPlan, ModelId } from "../src/api/types.ts";
import { ledger, simulate } from "../src/lib/battery.ts";
import { dayAt, fixtureDay, fixtureForecast, LATEST, MODELS, random } from "./generate.ts";

const battery: BatteryParams = { power_mw: 1, energy_mwh: 2, efficiency: 0.88, max_cycles: 1.5, wear_gbp_per_mwh: 5 };
const games = new Map<string, { offset: number; played: boolean }>();
let nextGame = 1;

const offsetOf = (day: string) => Math.round((Date.parse(day) - Date.parse(LATEST)) / 86400000);

/** A simple rule, not an optimiser: buy the two cheapest hours, sell the two dearest later ones. */
function rulePlan(prices: number[]): Action[] {
  const order = prices.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const buys = order.slice(0, 2).map((x) => x[1]);
  const after = Math.max(...buys);
  const sells = order.reverse().filter((x) => x[1] > after).slice(0, 2).map((x) => x[1]);
  return prices.map((_, i) => (buys.includes(i) ? "buy" : sells.includes(i) ? "sell" : "hold"));
}

function plan(actions: Action[], expected: number[], real: number[] | null): BatteryPlan {
  const sim = simulate(actions, battery);
  return {
    charge_mw: sim.charge_mw, discharge_mw: sim.discharge_mw, soc_mwh: sim.soc_mwh,
    profit_gbp: real ? ledger(sim, real, battery).total : null,
    expected_profit_gbp: ledger(sim, expected, battery).total,
  };
}

function route(method: string, url: URL, body: Record<string, unknown>): [number, unknown] {
  const path = url.pathname;
  const missing = (message: string, status = 404): [number, unknown] => [status, { error: { code: "test", message } }];
  if (path === "/health") return [200, { status: "ok", models: MODELS, data_through: dayAt(-1), missing: ["chronos"] }];
  if (path === "/meta") {
    return [200, {
      market: "GB N2EX day-ahead", currency: "GBP", unit: "GBP/MWh", champion: "lgbm",
      splits: { train: [dayAt(-90), dayAt(-60)], validation: [dayAt(-59), dayAt(-41)], test: [dayAt(-40), dayAt(-1)] },
      battery, attributions: ["TEST DATA"], simulated_money: true, price_min: -60, price_max: 260, test_data: true,
    }];
  }
  if (path === "/terrain") {
    const n = Math.min(120, Math.max(7, Number(url.searchParams.get("days") ?? 60)));
    return [200, { days: Array.from({ length: n }, (_, i) => fixtureDay(i - n + 1)) }];
  }
  if (path.startsWith("/day/")) {
    const day = path.slice(5);
    const offset = offsetOf(day);
    if (!(offset <= 0 && offset > -120)) return missing("There is no data for that day");
    const d = fixtureDay(offset);
    const real = offset < 0 ? (d.actual as number[]) : null;
    const model = (url.searchParams.get("model") ?? "lgbm") as ModelId;
    if (!MODELS.includes(model)) return missing("That model is not available");
    const f = fixtureForecast(offset, model);
    return [200, {
      day, hours: d.hours, labels_uk: d.labels_uk, actual: d.actual,
      forecasts: offset > -40 ? Object.fromEntries(MODELS.map((m) => [m, fixtureForecast(offset, m)])) : {},
      plan: plan(rulePlan(f.q50), f.q50, real),
      baseline_plan: plan(rulePlan(fixtureForecast(offset, "naive_d1").q50), f.q50, real),
      perfect_plan: real ? plan(rulePlan(real), real, real) : null,
      mae: real ? { [model]: real.reduce((s, v, i) => s + Math.abs(v - f.q50[i]), 0) / real.length } : {},
      asof: { price: `${dayAt(offset - 2)}T10:00:00Z`, weather: `${dayAt(offset - 1)}T06:33:00Z`, embedded: `${dayAt(offset - 1)}T06:00:00Z`, demand: `${dayAt(offset - 2)}T16:00:00Z` },
      gate_utc: `${dayAt(offset - 1)}T09:50:00Z`,
    }];
  }
  if (path === "/live") {
    const record = (offset: number, scored: boolean) => ({
      day: dayAt(offset), created_utc: `${dayAt(offset - 1)}T07:45:00Z`, gate_utc: `${dayAt(offset - 1)}T09:50:00Z`,
      seconds_before_gate: 7500, lead_class: offset > 0 ? "early" : "standard",
      sha256: "7e57da7a".repeat(8), chain_ok: true, model: "lgbm", forecast: fixtureForecast(Math.min(offset, 0), "lgbm"),
      score: scored ? { mae: 11.2, baseline_mae: 15.9, coverage80: 0.79, scored_utc: `${dayAt(offset - 1)}T12:00:00Z` } : null,
    });
    return [200, {
      next_gate_utc: new Date(Date.now() + 3 * 3600000).toISOString(), next_delivery_day: dayAt(1), now_utc: new Date().toISOString(),
      records: [record(1, false), record(0, false), record(-2, true)],
      missed: [{ day: dayAt(-1), reason: "TEST DATA: the PC was asleep" }],
    }];
  }
  if (path === "/results") {
    const row = (model: ModelId, mae: number) => ({
      model, mae, rmse: mae * 1.5, rmae: mae / 17, pinball: mae * 0.33, coverage50: 0.48, coverage80: 0.77, coverage90: 0.88,
      width80: mae * 2.4, winkler80: mae * 3.6, mae_ci: [mae - 0.9, mae + 1], dm_p: model === "naive_d1" ? null : 0.01,
      battery_gbp_per_day: 140 - mae * 2, capture: 0.9 - mae / 60, run_id: "test-run",
    });
    const months = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
    return [200, {
      period: [dayAt(-176), dayAt(-1)], n_days: 176, rows: [row("lgbm", 11), row("keras", 12.4), row("naive_d1", 17)],
      monthly: months.map((month, i) => ({ month, model: "lgbm", mae: 10 + i % 3, coverage80_raw: 0.62 + i * 0.02, coverage80_cal: 0.78 + (i % 2) * 0.03 })),
      by_hour: MODELS.flatMap((model, m) => Array.from({ length: 24 }, (_, hour) => ({ hour, model, mae: 9 + m * 3 + 6 * Math.exp(-(((hour - 17) / 3) ** 2)) }))),
      failures: [{ title: "TEST DATA failure note", text: "Placeholder text for layout only.", run_id: null }],
    }];
  }
  if (path === "/drift") {
    return [200, {
      generated_utc: `${dayAt(-1)}T12:00:00Z`, status: "warn",
      features: [{ name: "test_feature_a", psi: 0.14, status: "warn" }, { name: "test_feature_b", psi: 0.04, status: "ok" }],
      series: Array.from({ length: 40 }, (_, i) => ({ day: dayAt(i - 40), mae14: 11 + Math.sin(i / 6) * 2, coverage30: 0.78 })),
      champion_log: [{ day: dayAt(-30), champion: "lgbm", challenger: "keras", switched: false, reason: "TEST DATA" }],
    }];
  }
  if (path === "/game/start" && method === "POST") {
    const rand = random(typeof body.seed === "number" ? body.seed : Date.now() % 100000);
    const offset = -2 - Math.floor(rand() * 35);
    const id = `g${nextGame++}-${Math.floor(rand() * 1e9).toString(36)}`;
    games.set(id, { offset, played: false });
    const d = fixtureDay(offset);
    return [200, {
      game_id: id, hours: d.hours.map((_, i) => `H${i}`), labels_uk: d.labels_uk,
      hint: {
        yesterday: fixtureDay(offset - 1).actual, forecast: d.forecast,
        weekday: new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(d.hours[12])),
        month: new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(new Date(d.hours[12])),
        wind_ms: d.wind_ms, solar_mw: d.solar_mw,
      },
      battery,
    }];
  }
  const play = /^\/game\/([^/]+)\/play$/.exec(path);
  if (play && method === "POST") {
    const game = games.get(decodeURIComponent(play[1]));
    if (!game) return missing("This game has expired");
    if (game.played) return missing("This day is finished", 409);
    game.played = true;
    const d = fixtureDay(game.offset);
    const real = d.actual as number[];
    const f = d.forecast!;
    const you = plan(body.actions as Action[], f.q50, real);
    const ai = plan(rulePlan(f.q50), f.q50, real);
    const baseline = plan(rulePlan(fixtureDay(game.offset - 1).actual as number[]), f.q50, real);
    const perfect = plan(rulePlan(real), real, real);
    const cumulative = (p: BatteryPlan) => real.map((_, i) => ledger(p, real, battery, i + 1).total);
    const sold = you.discharge_mw.map((v, i) => (v > 0 ? real[i] : -Infinity));
    return [200, {
      day: d.day, actual: real, you: { ...you, notes: [] }, ai, baseline, perfect,
      cumulative: { you: cumulative(you), ai: cumulative(ai), baseline: cumulative(baseline), perfect: cumulative(perfect) },
      best_hour: sold.indexOf(Math.max(...sold)), worst_hour: real.indexOf(Math.min(...real)),
    }];
  }
  return missing("No such address");
}

export function handle(req: IncomingMessage, res: ServerResponse) {
  let text = "";
  req.on("data", (chunk) => (text += chunk));
  req.on("end", () => {
    const [status, payload] = route(req.method ?? "GET", new URL(req.url ?? "/", "http://localhost"), text ? JSON.parse(text) : {});
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  });
}
