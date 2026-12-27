import { LAND_BANDS, SEA } from "../lib/palette.ts";

export const rgb = (hex: string) => {
  const c = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
  return `vec3(${c.join(",")})`;
};

/** Mirrors lib/surface.ts. Change both together. */
export const EASE = /* glsl */ `
uniform float uStep;
float ease(float f) {
  if (uStep > 0.5) return step(0.5, f);
  return f + (f * f * (3.0 - 2.0 * f) - f) * 0.5;
}
`;

export const LAND_SAMPLE = /* glsl */ `
uniform sampler2D uData;
uniform float uRows;
uniform float uK;
uniform float uRise;
${EASE}
vec2 rowSample(int r, float u) {
  float n = texelFetch(uData, ivec2(0, r), 0).b;
  float x = u * n - 0.5;
  float i = clamp(floor(x), 0.0, n - 2.0);
  float f = clamp(x - i, 0.0, 1.0);
  float a = texelFetch(uData, ivec2(int(i), r), 0).r;
  float b = texelFetch(uData, ivec2(int(i) + 1, r), 0).r;
  float known = texelFetch(uData, ivec2(int(clamp(floor(u * n), 0.0, n - 1.0)), r), 0).g;
  return vec2(a + (b - a) * ease(f), known);
}
// price (GBP/MWh) and "published" flag at uv
vec2 land(vec2 uv) {
  float y = uv.y * uRows - 0.5;
  float r = clamp(floor(y), 0.0, max(uRows - 2.0, 0.0));
  float f = clamp(y - r, 0.0, 1.0);
  int r1 = int(min(r + 1.0, uRows - 1.0));
  vec2 a = rowSample(int(r), uv.x);
  vec2 b = rowSample(r1, uv.x);
  return vec2(mix(a.x, b.x, ease(f)), f < 0.5 ? a.y : b.y);
}
// the land rises oldest day first
float riseAt(float v) { return smoothstep(v * 0.6, v * 0.6 + 0.4, uRise); }
float heightAt(vec2 uv) { return land(uv).x * uK * riseAt(uv.y); }
`;

const bands = LAND_BANDS.slice(1)
  .map((b) => `  c = mix(c, ${rgb(b.colour)}, smoothstep(${(b.from - 3).toFixed(1)}, ${(b.from + 3).toFixed(1)}, p));`)
  .join("\n");

export const TINT = /* glsl */ `
vec3 landTint(float p) {
  vec3 c = ${rgb(LAND_BANDS[0].colour)};
${bands}
  if (p < 0.0) {
    c = mix(${rgb(SEA[0])}, ${rgb(SEA[1])}, smoothstep(5.0, 30.0, -p));
    c = mix(c, ${rgb(SEA[2])}, smoothstep(30.0, 90.0, -p));
  }
  return c;
}
`;

export const PAINT = /* glsl */ `
${TINT}
// anti-aliased line where p crosses a multiple of step
float contour(float p, float every, float width) {
  float g = p / every;
  float fw = max(fwidth(g), 1e-4);
  float d = abs(fract(g - 0.5) - 0.5) / fw;
  return (1.0 - smoothstep(width - 0.5, width + 0.5, d)) * (1.0 - smoothstep(0.25, 0.55, fw));
}
float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
uniform vec3 uSun;
uniform float uNight;
vec3 lit(vec3 base, vec3 normal, float shadow) {
  vec3 lamp = normalize(vec3(-0.35, 0.85, 0.4));
  vec3 dir = normalize(mix(uSun, lamp, uNight));
  float diffuse = max(dot(normal, dir), 0.0);
  float low = 1.0 - smoothstep(0.02, 0.35, uSun.y);
  vec3 warm = mix(vec3(1.04, 1.01, 0.96), vec3(1.12, 0.96, 0.80), low * (1.0 - uNight));
  float sh = mix(mix(0.3, 1.0, shadow), 1.0, uNight);
  vec3 sky = mix(vec3(0.82, 0.84, 0.88), vec3(0.80, 0.78, 0.76), uNight);
  // a little shading by slope alone, so that relief reads at noon too
  float slope = 0.86 + 0.14 * normal.y;
  return base * slope * (sky + warm * 0.36 * diffuse * sh);
}
`;
