import type { Action, BatteryParams, Quantiles } from "../api/types.ts";

export interface Sim {
  /** What actually happens each hour: an impossible move becomes "hold". */
  applied: Action[];
  charge_mw: number[];
  discharge_mw: number[];
  soc_mwh: number[];
  refused: (string | null)[];
}

const EPS = 1e-6;

/** Full-power blocks against the same limits as the server: capacity, empty, and cycles per day. */
export function simulate(actions: Action[], p: BatteryParams): Sim {
  const one = Math.sqrt(p.efficiency);
  const out: Sim = { applied: [], charge_mw: [], discharge_mw: [], soc_mwh: [], refused: [] };
  let soc = 0;
  let drawn = 0; // MWh taken out of storage so far
  const budget = p.max_cycles * p.energy_mwh;
  for (const action of actions) {
    let charge = 0;
    let discharge = 0;
    let refused: string | null = null;
    if (action === "buy") {
      charge = Math.min(p.power_mw, (p.energy_mwh - soc) / one);
      if (charge <= EPS) { charge = 0; refused = "Battery is full"; }
    } else if (action === "sell") {
      const take = Math.min(p.power_mw / one, soc, budget - drawn);
      if (take <= EPS) refused = soc <= EPS ? "Battery is empty" : "Daily cycle limit reached";
      else discharge = take * one;
    }
    soc += charge * one - discharge / one;
    drawn += discharge / one;
    out.applied.push(refused ? "hold" : action);
    out.refused.push(refused);
    out.charge_mw.push(charge);
    out.discharge_mw.push(discharge);
    out.soc_mwh.push(Math.max(0, soc));
  }
  return out;
}

export interface Ledger { bought: number; sold: number; wear: number; total: number }

export function ledger(plan: { charge_mw: number[]; discharge_mw: number[] }, prices: ArrayLike<number | null>, p: BatteryParams, upTo = plan.charge_mw.length): Ledger {
  let bought = 0, sold = 0, wear = 0;
  for (let i = 0; i < upTo; i++) {
    const price = prices[i];
    if (price === null || price === undefined) continue;
    bought += plan.charge_mw[i] * price;
    sold += plan.discharge_mw[i] * price;
    wear += plan.discharge_mw[i] * p.wear_gbp_per_mwh;
  }
  return { bought, sold, wear, total: sold - bought - wear };
}

/** Profit of a plan if the forecast median is right, with a cautious and a hopeful case from the 10% and 90% quantiles. */
export function outlook(sim: Sim, f: Quantiles, p: BatteryParams) {
  const pick = (buy: number[], sell: number[]) =>
    sim.charge_mw.reduce((sum, c, i) => sum - c * buy[i] + sim.discharge_mw[i] * (sell[i] - p.wear_gbp_per_mwh), 0);
  return { middle: pick(f.q50, f.q50), low: pick(f.q90, f.q10), high: pick(f.q10, f.q90) };
}
