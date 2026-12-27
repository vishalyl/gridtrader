import type { ModelId } from "../api/types.ts";

export const gbp = (v: number | null | undefined, digits = 0): string => {
  if (v === null || v === undefined || Number.isNaN(v)) return "n/a";
  const text = Math.abs(v).toFixed(digits);
  return `${v < 0 && Number(text) !== 0 ? "−" : ""}£${text}`;
};

const asDate = (day: string) => new Date(`${day}T12:00:00Z`);
const fmt = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options });
  return (day: string) => f.format(asDate(day));
};
export const dayShort = fmt({ weekday: "short", day: "numeric", month: "short" });
export const dayLong = fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const dayTiny = fmt({ day: "numeric", month: "short" });

const ukTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
const ukStamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
export const timeUk = (iso: string) => ukTime.format(new Date(iso));
export const stampUk = (iso: string) => `${ukStamp.format(new Date(iso))} UK`;

export const duration = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
};

export const MODEL_NAMES: Record<ModelId, string> = {
  lgbm: "LightGBM",
  keras: "Keras sequence",
  chronos: "Chronos-3, no weather",
  chronos_cov: "Chronos-3 with weather",
  blend: "Blend",
  naive_d1: "Same hour yesterday",
  naive_d7: "Same hour last week",
  naive_mix: "Simple rule",
};
