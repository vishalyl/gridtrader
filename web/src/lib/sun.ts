const RAD = Math.PI / 180;
export const LATITUDE = 54;
export const LONGITUDE = -2;

export interface SunPosition { elevation: number; azimuth: number }

/** Low precision solar position (Astronomical Almanac), good to about 0.1 degree. Degrees; azimuth from north, clockwise. */
export function sunPosition(utcMs: number, lat = LATITUDE, lon = LONGITUDE): SunPosition {
  const d = utcMs / 86400000 - 10957.5; // days since J2000.0
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const hourAngle = (gmst * 15 + lon) * RAD - ra;
  const phi = lat * RAD;
  const elevation = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(hourAngle));
  const azimuth = Math.atan2(-Math.sin(hourAngle), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(hourAngle));
  return { elevation: elevation / RAD, azimuth: ((azimuth / RAD) + 360) % 360 };
}

/** Unit vector in scene space: +x east, +y up, -z north. */
export function sunVector({ elevation, azimuth }: SunPosition): [number, number, number] {
  const el = elevation * RAD;
  const az = azimuth * RAD;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

export type Daylight = "day" | "low" | "night";
export const daylight = (elevation: number): Daylight => (elevation < -1 ? "night" : elevation < 8 ? "low" : "day");
