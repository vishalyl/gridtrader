import type { Quantiles, TerrainDay } from "../api/types.ts";
import { sampleHours } from "./surface.ts";

/** Widest day: 25 hours when the clocks go back. */
export const COLS = 25;

export interface LandGrid {
  days: TerrainDay[];
  rows: number;
  /** RGBA per cell, row 0 = oldest day: price, published (1/0), hours in that day, unused. */
  data: Float32Array<ArrayBuffer>;
}

/** Fill gaps only so that neighbouring cells interpolate sensibly. The shader cuts a hole there. */
function filled(actual: (number | null)[]): number[] {
  return actual.map((v, i) => {
    if (v !== null) return v;
    for (let d = 1; d < actual.length; d++) {
      const near = actual[i - d] ?? actual[i + d];
      if (near !== null && near !== undefined) return near;
    }
    return 0;
  });
}

export const hasPrices = (day: TerrainDay) => day.actual.some((v) => v !== null);

export function landGrid(all: TerrainDay[]): LandGrid {
  const days = all.filter(hasPrices);
  const rows = Math.max(days.length, 1);
  const data = new Float32Array(COLS * rows * 4);
  days.forEach((day, r) => {
    const values = filled(day.actual);
    const n = values.length;
    for (let c = 0; c < COLS; c++) {
      const i = Math.min(c, n - 1);
      const at = (r * COLS + c) * 4;
      data[at] = values[i];
      data[at + 1] = day.actual[i] === null ? 0 : 1;
      data[at + 2] = n;
    }
  });
  return { days, rows, data };
}

export interface StripData {
  n: number;
  /** RGBA per hour: q10, q25, q75, q90. The fog is drawn from these and nothing else. */
  band: Float32Array<ArrayBuffer>;
  /** RGBA per hour: q50, actual (or q50), price published (1/0), hours. */
  mid: Float32Array<ArrayBuffer>;
}

export function stripData(forecast: Quantiles, actual: (number | null)[] | null): StripData {
  const n = forecast.q50.length;
  const band = new Float32Array(COLS * 4);
  const mid = new Float32Array(COLS * 4);
  for (let c = 0; c < COLS; c++) {
    const i = Math.min(c, n - 1);
    band.set([forecast.q10[i], forecast.q25[i], forecast.q75[i], forecast.q90[i]], c * 4);
    const real = actual?.[i] ?? null;
    mid.set([forecast.q50[i], real ?? forecast.q50[i], real === null ? 0 : 1, n], c * 4);
  }
  return { n, band, mid };
}

/** What the fog shader sees at u: the height of its bottom, core and top in GBP. */
export function fogAt(strip: StripData, u: number) {
  const channel = (k: number) =>
    sampleHours(Array.from({ length: strip.n }, (_, i) => strip.band[i * 4 + k]), strip.n, u);
  return { q10: channel(0), q25: channel(1), q75: channel(2), q90: channel(3) };
}

/** "19 of 24 hours inside the 80% range": indices of the hours outside it, and how many had a price. */
export function coverage(forecast: Quantiles, actual: (number | null)[]) {
  const outside: number[] = [];
  let known = 0;
  actual.forEach((v, i) => {
    if (v === null) return;
    known++;
    if (v < forecast.q10[i] || v > forecast.q90[i]) outside.push(i);
  });
  return { known, inside: known - outside.length, outside };
}
