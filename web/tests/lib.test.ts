import { splitName } from "../src/lib/story.ts";
import { describe, expect, it } from "vitest";
import { ledger, outlook, simulate } from "../src/lib/battery.ts";
import { coverage, landGrid, COLS } from "../src/lib/grid.ts";
import { duration, gbp } from "../src/lib/format.ts";
import { contrast, FADED, INK, PAPER, SELL, BUY, PAPER_SHADE } from "../src/lib/palette.ts";
import { gameKey } from "../src/lib/keys.ts";
import { copyYesterday, suggest } from "../src/lib/plans.ts";
import { gameScale, unitsPerPound } from "../src/scene/layout.ts";
import { sunPosition, sunVector } from "../src/lib/sun.ts";
import { sameHourBefore } from "../src/lib/story.ts";
import { plainNotes, story } from "../src/views/Game.tsx";
import { stage } from "../src/scene/stage.ts";
import { useStore } from "../src/state/store.ts";
import type { Action, GameResult, BatteryParams, Quantiles } from "../src/api/types.ts";
import { fixtureDay } from "../dev-fixtures/generate.ts";

const p: BatteryParams = { power_mw: 1, energy_mwh: 2, efficiency: 0.88, max_cycles: 1.5, wear_gbp_per_mwh: 5 };

describe("sun over 54N 2W", () => {
  it("stands 90 - 54 -/+ 23.44 degrees high, due south, at noon on the solstices", () => {
    const winter = sunPosition(Date.UTC(2026, 11, 21, 12, 6));
    const summer = sunPosition(Date.UTC(2026, 5, 21, 12, 10));
    expect(winter.elevation).toBeCloseTo(12.56, 0);
    expect(summer.elevation).toBeCloseTo(59.44, 0);
    expect(Math.abs(winter.azimuth - 180)).toBeLessThan(1.5);
    expect(Math.abs(summer.azimuth - 180)).toBeLessThan(2.5);
  });
  it("is below the horizon at midnight and in the east in the morning", () => {
    expect(sunPosition(Date.UTC(2026, 2, 20, 0)).elevation).toBeLessThan(-30);
    const morning = sunVector(sunPosition(Date.UTC(2026, 5, 21, 6)));
    expect(morning[0]).toBeGreaterThan(0.5);
  });
});

describe("keys in the game", () => {
  it("plays on Enter from an hour or the page, but leaves other buttons alone", () => {
    expect(gameKey("Enter", "slot")).toBe("play");
    expect(gameKey("Enter", "page")).toBe("play");
    expect(gameKey("Enter", "control")).toBeNull();
  });
  it("leaves Space to the focused hour and maps the other keys", () => {
    expect(gameKey(" ", "slot")).toBeNull();
    expect(gameKey("B", "slot")).toEqual({ place: "buy" });
    expect(gameKey("s", "page")).toEqual({ place: "sell" });
    expect(gameKey("Backspace", "slot")).toEqual({ place: "hold" });
    expect(gameKey("ArrowRight", "slot")).toEqual({ move: 1 });
  });
});

describe("the height of a dear day in the game", () => {
  it("keeps the peak within 5.2 units and leaves ordinary days on the scale of the map", () => {
    expect(621 * unitsPerPound(gameScale(300, 621))).toBeCloseTo(5.2);
    expect(unitsPerPound(gameScale(300, 200))).toBe(unitsPerPound(300));
  });
});

describe("leaving the game", () => {
  const day = { ...fixtureDay(-3), actual: Array(24).fill(59) };
  for (const lifted of [true, false]) {
    it(`gives the map its own fog back, ${lifted ? "lifted" : "down"}`, () => {
      const hours = day.hours.length;
      useStore.setState({ days: [day], dayIndex: 0, view: "atlas", lifted, revealed: lifted ? hours : 0 });
      stage.lift = lifted ? hours : 0;
      useStore.getState().setView("game");
      stage.lift = lifted ? 0 : 17; // what the game does to the shared fog
      useStore.getState().setView("atlas");
      expect(stage.lift).toBe(lifted ? hours : 0);
      expect(useStore.getState()).toMatchObject({ lifted, revealed: lifted ? hours : 0 });
    });
  }
});

describe("the result card", () => {
  it("claims the cheapest price only when that hour was bought", () => {
    const labels = ["12:00", "13:00", "14:00", "15:00"];
    const told = (at: number, prices: number[]) => story({
      actual: prices, best_hour: 3,
      you: { charge_mw: prices.map((_, i) => (i === at ? 1 : 0)), discharge_mw: [0, 0, 0, 0.88] },
    } as unknown as GameResult, labels);
    expect(told(1, [90, 74, 75, 120])).toContain("You bought at the cheapest price of the day.");
    expect(told(2, [90, 74.4, 75, 120])).toContain("You bought within £1 of the cheapest hour, 13:00 (£74).");
    expect(told(0, [90, 74, 75, 120])).toContain("The cheapest hour was 13:00 (£74).");
    expect(told(9, [90, 74, 75, 120])).toContain("The cheapest hour was 13:00 (£74).");
  });

  it("puts the server's notes in plain words with the hour named", () => {
    const labels = ["23:00", "00:00", "01:00"];
    expect(plainNotes(["block 3: only 0.76 MWh available", "block 1: battery empty, held", "1.00 MWh left in the battery earns nothing"], labels))
      .toBe("At 01:00: the battery could sell only 0.76 MWh. At 23:00: battery empty, held. 1.00 MWh left in the battery earns nothing.");
  });
});

describe("battery", () => {
  const day = (acts: Partial<Record<number, Action>>) => Array.from({ length: 24 }, (_, i) => acts[i] ?? "hold");
  it("refuses to sell when empty and to buy when full", () => {
    const sim = simulate(day({ 0: "sell", 1: "buy", 2: "buy", 3: "buy", 4: "buy" }), p);
    expect(sim.refused[0]).toBe("Battery is empty");
    expect(sim.soc_mwh[3]).toBeCloseTo(2);
    expect(sim.refused[4]).toBe("Battery is full");
    expect(Math.max(...sim.soc_mwh)).toBeLessThanOrEqual(2 + 1e-9);
  });
  it("loses 12% over a round trip and respects the cycle limit", () => {
    const sim = simulate(day({ 0: "buy", 1: "sell" }), p);
    expect(sim.discharge_mw[1] / sim.charge_mw[0]).toBeCloseTo(0.88);
    const many = simulate(Array.from({ length: 24 }, (_, i) => (i % 2 ? "sell" : "buy")), p);
    const out = many.discharge_mw.reduce((a, b) => a + b, 0) / Math.sqrt(p.efficiency);
    expect(out).toBeLessThanOrEqual(p.max_cycles * p.energy_mwh + 1e-9);
    expect(many.refused).toContain("Daily cycle limit reached");
  });
  it("books hand-worked money, and pays for buying below zero", () => {
    const book = ledger({ charge_mw: [1, 0], discharge_mw: [0, 0.88] }, [-10, 100], p);
    expect(book).toEqual({ bought: -10, sold: 88, wear: 4.4, total: 88 + 10 - 4.4 });
  });
  it("puts the cautious case below the middle and the hopeful one above", () => {
    const flat = (v: number) => Array<number>(2).fill(v);
    const f: Quantiles = { q05: flat(0), q10: flat(40), q25: flat(45), q50: flat(50), q75: flat(55), q90: flat(60), q95: flat(70) };
    const view = outlook(simulate(["buy", "sell"], p), f, p);
    expect(view.low).toBeLessThan(view.middle);
    expect(view.high).toBeGreaterThan(view.middle);
  });
  it("suggests moves until the battery is used twice, all of them possible", () => {
    const median = [80, 40, 42, 60, 70, 90, 120, 118, 75, 60];
    let plan: Action[] = median.map(() => "hold");
    const moves: string[] = [];
    for (let next = suggest(median, plan); next; next = suggest(median, plan)) {
      moves.push(`${next.action} ${next.hour}`);
      plan = plan.map((a, i) => (i === next!.hour ? next!.action : a));
      expect(moves.length).toBeLessThan(6);
    }
    expect(moves).toEqual(["buy 1", "sell 6", "buy 2", "sell 7"]);
    expect(simulate(plan, p).refused.every((x) => !x)).toBe(true);
    expect(suggest([50, 49, 51, 50], ["hold", "buy", "sell", "hold"])).toBeNull();
  });
  it("copies yesterday's cheap and dear hours in an order that can be traded", () => {
    const plan = copyYesterday(fixtureDay(-3).actual as number[], 24);
    expect(plan.filter((a) => a === "buy")).toHaveLength(2);
    expect(plan.lastIndexOf("buy")).toBeLessThan(plan.indexOf("sell"));
  });
});

describe("data handling", () => {
  it("marks missing hours as holes and keeps each day's own hour count", () => {
    const day = fixtureDay(-5);
    const short = { ...day, hours: day.hours.slice(0, 23), labels_uk: day.labels_uk.slice(0, 23), actual: day.actual.slice(0, 23) };
    short.actual[4] = null;
    const grid = landGrid([short, fixtureDay(-4), fixtureDay(0)]);
    expect(grid.rows).toBe(2); // the forecast-only day is not land
    expect(grid.data[4 * 4 + 1]).toBe(0);
    expect(grid.data[5 * 4 + 1]).toBe(1);
    expect(grid.data[2]).toBe(23);
    expect(grid.data[COLS * 4 + 2]).toBe(24);
  });
  it("counts coverage only over published hours", () => {
    const flat = (v: number) => [v, v, v, v];
    const f: Quantiles = { q05: flat(0), q10: flat(10), q25: flat(15), q50: flat(20), q75: flat(25), q90: flat(30), q95: flat(40) };
    expect(coverage(f, [10, 31, null, 5])).toEqual({ known: 3, inside: 1, outside: [1, 3] });
  });
  it("matches the day before by UK clock hour", () => {
    const days = [fixtureDay(-3), fixtureDay(-2)];
    expect(sameHourBefore(days, 1, 17)).toBe(days[0].actual[17]);
    expect(sameHourBefore(days, 0, 17)).toBeNull();
  });
  it("formats money and time", () => {
    expect(gbp(-12.4)).toBe("−£12");
    expect(gbp(-0.2)).toBe("£0");
    expect(gbp(null)).toBe("n/a");
    expect(duration(7500)).toBe("2 h 05 min");
  });
});

describe("contrast of text on its ground", () => {
  it.each([[INK, PAPER], [FADED, PAPER], [INK, PAPER_SHADE], ["#ffffff", BUY], ["#ffffff", SELL], [SELL, PAPER], [BUY, PAPER]])("%s on %s reaches 4.5:1", (a, b) => {
    expect(contrast(a, b)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("period names on the scores", () => {
  const splits = { train: ["2024-01-01", "2026-02-28"], validation: ["2026-03-01", "2026-06-30"], test: ["2026-07-01", "2026-12-23"] } as const;
  const mutable = JSON.parse(JSON.stringify(splits)) as Parameters<typeof splitName>[1];
  it("names validation and test from the dates the API sends, so new results need no code change", () => {
    expect(splitName(["2026-03-01", "2026-06-30"], mutable).word).toBe("Validation");
    expect(splitName(["2026-07-01", "2026-12-23"], mutable).word).toBe("Test");
    expect(splitName(["2025-01-01", "2026-12-23"], mutable).word).toBe("Scored");
  });
});
