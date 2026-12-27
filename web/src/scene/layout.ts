// World units. x: hour of day, z: delivery day (newest at the front), y: price.
export const W = 12;
export const D = 13;
export const GAP = 0.95;
export const STRIP_D = 2.5;
export const BASE = -0.95;
export const STRIP_Z0 = D / 2 + GAP;
export const STRIP_Z1 = STRIP_Z0 + STRIP_D;

/** Units per GBP/MWh: linear, and the same for every day on the sheet. */
export const unitsPerPound = (priceMax: number) => Math.min(0.016, 6.6 / Math.max(priceMax, 1));

/** The price that sets the scale in the game: a day too dear for the camera is drawn lower, so its peak stays in view. */
export const gameScale = (sheetMax: number, dayMax: number) => Math.max(sheetMax, dayMax * (6.6 / 5.2));

export const xOf = (u: number) => (u - 0.5) * W;
export const uOf = (x: number) => x / W + 0.5;
export const zOfRow = (row: number, rows: number) => ((row + 0.5) / rows - 0.5) * D;
