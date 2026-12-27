// The same interpolation the shaders use (see scene/glsl.ts), so that tests can read what the shaders draw.

/** Blend weight between two neighbouring hour centres. Never overshoots, so no value is invented outside its neighbours. */
export function ease(f: number, stepped: boolean): number {
  if (stepped) return f < 0.5 ? 0 : 1;
  return f + (f * f * (3 - 2 * f) - f) * 0.5;
}

/** Value at u in [0,1] across n hour columns. At the centre of hour i, u = (i+0.5)/n, it is exactly values[i]. */
export function sampleHours(values: ArrayLike<number>, n: number, u: number, stepped = false): number {
  if (n === 1) return values[0];
  const x = u * n - 0.5;
  const i = Math.min(Math.max(Math.floor(x), 0), n - 2);
  const f = Math.min(Math.max(x - i, 0), 1);
  return values[i] + (values[i + 1] - values[i]) * ease(f, stepped);
}

export const hourCentre = (i: number, n: number) => (i + 0.5) / n;
