// "The AI was off by £12 on average": computed from the hours revealed so far, never stored.
import type { Quantiles, TerrainDay } from "../api/types.ts";
import { sameHourBefore } from "./story.ts";

export interface Verdict { hours: number; total: number; mae: number; misses: number; copyMae: number | null }

export function verdict(days: TerrainDay[], index: number, forecast: Quantiles, revealed = Infinity): Verdict | null {
  const day = days[index];
  if (!day) return null;
  let hours = 0, total = 0, off = 0, misses = 0, copyOff = 0, copies = 0;
  day.actual.forEach((v, i) => {
    if (v === null) return;
    total++;
    if (i >= revealed) return;
    hours++;
    off += Math.abs(v - forecast.q50[i]);
    if (v < forecast.q10[i] || v > forecast.q90[i]) misses++;
    const before = sameHourBefore(days, index, i);
    if (before !== null) { copies++; copyOff += Math.abs(v - before); }
  });
  if (!total) return null;
  return { hours, total, mae: hours ? off / hours : 0, misses, copyMae: copies ? copyOff / copies : null };
}

/** The most recent day whose real prices are out and which had a forecast: the replay shown first. */
export function lastSettled(days: TerrainDay[]): number {
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].forecast && days[i].actual.every((v) => v !== null)) return i;
  }
  return days.length - 1;
}

/** How much smaller the model's miss is than the miss from copying yesterday: 0.1 is 10% better. */
export const leadOver = (mae: number, copy: number) => (copy - mae) / copy;

const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;

/** The recent record in one plain sentence, worded from the size of the gap. `whole` is the lead over the scored period. */
export function lately(recent: number, whole: number | null, period: string): string {
  if (recent <= -0.03) return `Lately copying yesterday has beaten it, by ${pct(recent)}.`;
  if (recent < 0.03) return "Lately it has been no better than copying yesterday.";
  if (whole !== null && whole - recent > 0.08) return `Lately its lead has shrunk: ${pct(recent)} better than copying yesterday, against ${pct(whole)} over ${period}.`;
  if (whole !== null && recent - whole > 0.08) return `Lately its lead has grown: ${pct(recent)} better than copying yesterday, against ${pct(whole)} over ${period}.`;
  return `Lately it has been ${pct(recent)} better than copying yesterday.`;
}
