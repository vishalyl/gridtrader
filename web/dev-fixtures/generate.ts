// TEST DATA. Invented prices for building the interface before the API exists. Never bundled into the app.
import type { ModelId, Quantiles, TerrainDay } from "../src/api/types.ts";

export function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 86400000;
export const LATEST = "2026-12-25";
export const dayAt = (offset: number) => new Date(Date.parse(`${LATEST}T00:00:00Z`) + offset * DAY).toISOString().slice(0, 10);

const bump = (h: number, at: number, width: number) => Math.exp(-(((h - at) / width) ** 2));

export function fixtureDay(offset: number): TerrainDay {
  const day = dayAt(offset);
  const rand = random(Date.parse(day) / DAY);
  const weekend = [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
  const windy = Math.max(0, Math.sin(offset * 0.47) + Math.sin(offset * 0.19 + 2) - 0.4);
  const base = 78 + 18 * Math.sin(offset * 0.11) - (weekend ? 10 : 0) - windy * 34;
  const truth = Array.from({ length: 24 }, (_, h) =>
    base + 38 * bump(h, 8, 2.2) + (78 + 22 * Math.sin(offset * 0.7)) * bump(h, 17, 2.1) - 30 * bump(h, 2.5, 3.5) - 14 * bump(h, 13, 2.5));
  const forecast = quantiles(truth.map((v) => v + (rand() - 0.5) * 14), rand);
  const actual = truth.map((v) => Math.round((v + (rand() - 0.5) * 24 - (windy > 0.8 && v < 60 ? 45 : 0)) * 100) / 100);
  const start = Date.parse(`${day}T00:00:00Z`) - 3600000;
  return {
    day,
    hours: truth.map((_, h) => new Date(start + h * 3600000).toISOString().replace(".000", "")),
    labels_uk: truth.map((_, h) => `${String((h + 23) % 24).padStart(2, "0")}:00`),
    actual: offset >= 0 ? truth.map(() => null) : actual,
    forecast: offset > -40 ? forecast : null,
    model: offset > -40 ? "lgbm" : null,
    split: offset >= 0 ? "live" : "test",
    wind_ms: truth.map((_, h) => Math.round((6 + windy * 7 + 2 * Math.sin(h / 4 + offset) + rand()) * 10) / 10),
    solar_mw: truth.map((_, h) => Math.round(2600 * bump(h, 12, 2.6) * (0.6 + rand() * 0.4))),
  };
}

export function quantiles(median: number[], rand: () => number): Quantiles {
  const spread = median.map((v, h) => 7 + 0.09 * Math.abs(v) + 6 * bump(h, 17, 3) + rand() * 3);
  const at = (k: number) => median.map((v, h) => Math.round((v + k * spread[h]) * 100) / 100);
  return { q05: at(-1.65), q10: at(-1.28), q25: at(-0.67), q50: at(0), q75: at(0.67), q90: at(1.28), q95: at(1.65) };
}

export const MODELS: ModelId[] = ["lgbm", "keras", "naive_d1"];

export function fixtureForecast(offset: number, model: ModelId): Quantiles {
  const own = fixtureDay(Math.max(offset, -39)).forecast!;
  if (model === "lgbm") return own;
  const rand = random(offset * 31 + model.length);
  const wider = model === "keras" ? 1.2 : 1.8;
  const median = own.q50.map((v) => v + (rand() - 0.5) * (model === "keras" ? 12 : 30));
  const scale = (q: number[]) => q.map((v, h) => median[h] + (v - own.q50[h]) * wider);
  return { q05: scale(own.q05), q10: scale(own.q10), q25: scale(own.q25), q50: median, q75: scale(own.q75), q90: scale(own.q90), q95: scale(own.q95) };
}
