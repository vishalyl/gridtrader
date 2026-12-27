// Plain sentences built from the data.
import type { Quantiles, TerrainDay } from "../api/types.ts";
import { dayShort, gbp } from "./format.ts";

export function dayRange(days: TerrainDay[]): string {
  if (!days.length) return "";
  return `${days.length} days, ${dayShort(days[0].day)} to ${dayShort(days[days.length - 1].day)}`;
}

export function headline(day: TerrainDay, forecast: Quantiles | null): string {
  if (day.actual.every((v) => v === null)) {
    if (!forecast) return `No forecast was made for ${dayShort(day.day)}.`;
    const top = forecast.q50.indexOf(Math.max(...forecast.q50));
    return `${dayShort(day.day)} looks dearest around ${day.labels_uk[top]}, about ${gbp(forecast.q50[top])}.`;
  }
  const known = day.actual.map((v) => v ?? -Infinity);
  const top = known.indexOf(Math.max(...known));
  const low = day.actual.filter((v): v is number => v !== null && v < 0).length;
  const extra = low ? ` ${low} ${low === 1 ? "hour" : "hours"} fell below zero.` : "";
  return `${dayShort(day.day)} was dearest at ${day.labels_uk[top]}: ${gbp(known[top])} per MWh.${extra}`;
}

/** Price on the previous delivery day at the same UK clock hour. */
export function sameHourBefore(days: TerrainDay[], index: number, hour: number): number | null {
  const label = days[index]?.labels_uk[hour];
  const before = days[index - 1];
  if (!label || !before) return null;
  const i = before.labels_uk.indexOf(label);
  return i < 0 ? null : before.actual[i];
}

/** Which fixed split a set of scores comes from, read off the period the API reports. */
export function splitName(period: [string, string], splits: Partial<Record<"train" | "validation" | "test", [string, string]>> | undefined) {
  const [from, to] = period;
  const part = (["test", "validation", "train"] as const).find((k) => splits?.[k] && from >= splits[k][0] && to <= splits[k][1]);
  return { part, word: part === "test" ? "Test" : part === "validation" ? "Validation" : part === "train" ? "Training" : "Scored" };
}
