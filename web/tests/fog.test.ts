// The fog's top and bottom must be the real quantiles. These tests read what is handed to the fog shader.
import { describe, expect, it } from "vitest";
import { fogAt, stripData } from "../src/lib/grid.ts";
import { hourCentre, sampleHours } from "../src/lib/surface.ts";
import { World } from "../src/scene/world.ts";
import { W } from "../src/scene/layout.ts";
import { fixtureDay, random } from "../dev-fixtures/generate.ts";

const forecastOf = (n: number, seed: number) => {
  const rand = random(seed);
  const q50 = Array.from({ length: n }, () => Math.round((rand() * 320 - 60) * 100) / 100);
  const at = (k: number) => q50.map((v) => v + k);
  return { q05: at(-30), q10: at(-21.5), q25: at(-9), q50, q75: at(11), q90: at(26.25), q95: at(33) };
};

describe("fog equals the quantiles at rest", () => {
  it.each([23, 24, 25])("holds q10, q25, q75 and q90 exactly at every hour of a %i hour day", (n) => {
    const f = forecastOf(n, n);
    const strip = stripData(f, null);
    for (let i = 0; i < n; i++) {
      const fog = fogAt(strip, hourCentre(i, n));
      expect(fog.q10).toBeCloseTo(f.q10[i], 3);
      expect(fog.q25).toBeCloseTo(f.q25[i], 3);
      expect(fog.q75).toBeCloseTo(f.q75[i], 3);
      expect(fog.q90).toBeCloseTo(f.q90[i], 3);
    }
  });

  it("never leaves the range of the two neighbouring hours between hours", () => {
    const rand = random(7);
    const values = Array.from({ length: 24 }, () => rand() * 200 - 50);
    for (let k = 0; k < 2000; k++) {
      const u = rand();
      const i = Math.min(22, Math.max(0, Math.floor(u * 24 - 0.5)));
      const v = sampleHours(values, 24, u);
      expect(v).toBeGreaterThanOrEqual(Math.min(values[i], values[i + 1]) - 1e-9);
      expect(v).toBeLessThanOrEqual(Math.max(values[i], values[i + 1]) + 1e-9);
    }
  });

  it("reaches the shader unchanged: texture and fog box of the drawn world", () => {
    const day = fixtureDay(0);
    const f = day.forecast!;
    const world = new World(8);
    world.setPriceScale(260);
    world.setStrip({ forecast: f, actual: day.actual, title: "t", wind: day.wind_ms, solar: day.solar_mw, ghost: null });
    const uniforms = (world as unknown as { strip: { uBand: { value: { image: { data: Float32Array } } }; uK: { value: number }; uMin: { value: { x: number; y: number } }; uMax: { value: { x: number; y: number } }; uFog: { value: number } } }).strip;
    const data = uniforms.uBand.value.image.data;
    for (const hour of [3, 11, 17]) {
      expect(data[hour * 4]).toBeCloseTo(f.q10[hour], 3);
      expect(data[hour * 4 + 3]).toBeCloseTo(f.q90[hour], 3);
    }
    const k = uniforms.uK.value;
    // the march is bounded by a box that must contain the highest q90 and the lowest q10
    expect(uniforms.uMax.value.y).toBeGreaterThanOrEqual(Math.max(...f.q90) * k);
    expect(uniforms.uMin.value.y).toBeLessThanOrEqual(Math.min(...f.q10) * k + 1e-9);
    expect(uniforms.uMax.value.x - uniforms.uMin.value.x).toBeCloseTo(W);
  });
});
