import type { Action } from "../api/types.ts";

/** A player's shortcut: buy yesterday's two cheapest hours, sell its two dearest later ones. */
export function copyYesterday(yesterday: number[], hours: number): Action[] {
  const ranked = yesterday.slice(0, hours).map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const buys = ranked.slice(0, 2).map((x) => x[1]);
  const after = Math.max(...buys);
  const sells = ranked.reverse().filter((x) => x[1] > after).slice(0, 2).map((x) => x[1]);
  return Array.from({ length: hours }, (_, i) => (buys.includes(i) ? "buy" : sells.includes(i) ? "sell" : "hold"));
}

export interface Suggestion { hour: number; action: "buy" | "sell" }

/** One more buy before the first sale and one more sale after the last buy: the battery holds two hours. */
function secondPair(median: number[], actions: Action[]): Suggestion | null {
  const count = (a: Action) => actions.filter((x) => x === a).length;
  const best = (from: number, to: number, dear: boolean) => {
    let hour = -1;
    for (let i = from; i < to; i++) if (actions[i] === "hold" && (hour < 0 || (dear ? median[i] > median[hour] : median[i] < median[hour]))) hour = i;
    return hour;
  };
  if (count("sell") !== 1 || count("buy") > 2) return null;
  const sale = best(actions.lastIndexOf("buy") + 1, actions.length, true);
  if (count("buy") === 2) return sale < 0 ? null : { hour: sale, action: "sell" };
  const buy = best(0, actions.indexOf("sell"), false);
  if (buy < 0) return null;
  const later = best(Math.max(buy, actions.indexOf("buy")) + 1, actions.length, true);
  // only worth it if the sale still pays after the energy lost in the battery
  return later >= 0 && median[later] * 0.88 > median[buy] ? { hour: buy, action: "buy" } : null;
}

/** The next move from the forecast alone: buy its cheapest hour, sell its dearest later one, then once more. */
export function suggest(median: number[], actions: Action[]): Suggestion | null {
  const bought = actions.indexOf("buy");
  if (bought < 0) {
    // leave room after it for a sale
    const early = median.slice(0, actions.length - 2);
    const hour = early.indexOf(Math.min(...early));
    return actions[hour] === "hold" ? { hour, action: "buy" } : null;
  }
  if (actions.includes("sell")) return secondPair(median, actions);
  let hour = -1;
  for (let i = bought + 1; i < actions.length; i++) if (hour < 0 || median[i] > median[hour]) hour = i;
  return hour < 0 || actions[hour] !== "hold" ? null : { hour, action: "sell" };
}
