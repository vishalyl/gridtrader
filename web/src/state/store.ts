import { create } from "zustand";
import { api, ApiError } from "../api/client.ts";
import { lastSettled } from "../lib/verdict.ts";
import type { DayDetail, Health, Meta, ModelId, TerrainDay, Recent, Results } from "../api/types.ts";
import gsap from "gsap";
import { animate, stage, wake } from "../scene/stage.ts";

export type View = "atlas" | "game" | "record" | "how" | "flat";
export type Quality = "high" | "low";

const media = (q: string) => typeof matchMedia === "function" && matchMedia(q).matches;
export const isPhone = () => media("(max-width: 760px)");

const readFlag = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
export const saveFlag = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
};

export interface State {
  view: View;
  status: "loading" | "ready" | "down" | "error";
  message: string;
  health: Health | null;
  meta: Meta | null;
  days: TerrainDay[];
  dayIndex: number;
  hour: number;
  model: ModelId;
  detail: DayDetail | null;
  detailError: string | null;
  hover: { where: "land" | "strip"; day: number; hour: number } | null;
  stepped: boolean;
  reduced: boolean;
  quality: Quality;
  qualityChosen: boolean;
  notice: string | null;
  lifted: boolean;
  /** the recent average, or null when the server has none saved */
  recent: Recent | null;
  /** the saved scores, for the comparison on the first screen */
  scores: Results | null;
  /** hours of the strip whose real price is showing */
  revealed: number;
  opening: boolean;
  tour: number | null;
  webgl: boolean;
  load: () => Promise<void>;
  setView: (view: View) => void;
  selectDay: (index: number, hour?: number) => void;
  setHour: (hour: number) => void;
  setModel: (model: ModelId) => void;
  toggleLift: () => void;
  resetLift: () => void;
  /** the last day with real prices, fog on, then lifting by itself */
  showReplay: () => void;
  showLatest: () => void;
  setQuality: (quality: Quality, chosen: boolean) => void;
  set: (patch: Partial<State>) => void;
}

let detailRequest = 0;

export const useStore = create<State>((set, get) => {
  async function loadDetail() {
    const { days, dayIndex, model } = get();
    const day = days[dayIndex];
    if (!day) return;
    const request = ++detailRequest;
    try {
      const detail = await api.day(day.day, shownModel(day, model));
      if (request === detailRequest) set({ detail, detailError: null });
    } catch (error) {
      if (request !== detailRequest) return;
      const down = error instanceof ApiError && error.status === 0;
      set(down ? { status: "down" } : { detail: null, detailError: (error as Error).message });
    }
    wake();
  }

  return {
    view: "atlas",
    status: "loading",
    message: "",
    health: null,
    meta: null,
    days: [],
    dayIndex: 0,
    hour: 17,
    model: "lgbm",
    detail: null,
    detailError: null,
    hover: null,
    stepped: false,
    reduced: readFlag("gt-reduced") ? readFlag("gt-reduced") === "1" : media("(prefers-reduced-motion: reduce)"),
    quality: (readFlag("gt-quality") as Quality | null) ?? (isPhone() ? "low" : "high"),
    qualityChosen: readFlag("gt-quality") !== null,
    notice: null,
    lifted: false,
    recent: null,
    scores: null,
    revealed: 0,
    opening: true,
    tour: null,
    webgl: true,

    async load() {
      const first = get().meta === null;
      if (first) set({ status: "loading" });
      try {
        const [health, meta, terrain] = await Promise.all([api.health(), api.meta(), api.terrain(isPhone() ? 14 : 60)]);
        const days = terrain.days;
        const model = health.models.includes(meta.champion) ? meta.champion : (days[days.length - 1]?.model ?? health.models[0]);
        // open on a replay of the last day with real prices, at midday: the sun is up and the sheet is bright
        const start = lastSettled(days);
        const noon = days[start]?.labels_uk.indexOf("12:00") ?? -1;
        set({ health, meta, days, model, status: "ready", ...(first ? { dayIndex: start, hour: noon >= 0 ? noon : 12 } : {}) });
        api.recent().then((recent) => set({ recent }), () => set({ recent: null }));
        api.results().then((scores) => set({ scores }), () => set({ scores: null }));
        await loadDetail();
      } catch (error) {
        const down = error instanceof ApiError && error.status === 0;
        set({ status: down ? "down" : "error", message: (error as Error).message });
      }
    },

    setView(view) {
      const { view: from, lifted, days, dayIndex } = get();
      if ((from === "game") !== (view === "game")) {
        // the map and the game share one fog: stop a lift in progress, and give the map its own back
        gsap.killTweensOf(stage);
        stage.fog = stage.rise = stage.draw = 1;
        if (from === "game") {
          stage.lift = lifted ? (days[dayIndex]?.hours.length ?? 24) : 0;
          set({ revealed: stage.lift });
        }
      }
      set({ view, hover: null, tour: null });
      wake(1500);
    },

    selectDay(index, hour) {
      const { days, dayIndex } = get();
      const next = Math.min(Math.max(index, 0), days.length - 1);
      if (next !== dayIndex) {
        stage.lift = 0;
        set({ dayIndex: next, lifted: false, revealed: 0, detail: null, detailError: null, hover: null });
        void loadDetail();
      }
      if (hour !== undefined) get().setHour(hour);
      wake(1200);
    },

    setHour(hour) {
      const day = get().days[get().dayIndex];
      set({ hour: Math.min(Math.max(hour, 0), (day?.hours.length ?? 24) - 1) });
      wake();
    },

    setModel(model) {
      set({ model });
      // the pencil land redraws and the fog thins out and returns
      stage.fog = 0;
      void loadDetail().then(() => animate({ fog: 1 }, get().reduced ? 0.15 : 0.4));
    },

    toggleLift() {
      const { lifted, days, dayIndex, reduced } = get();
      const hours = days[dayIndex]?.hours.length ?? 24;
      set({ lifted: !lifted });
      animate({ lift: lifted ? 0 : hours }, reduced ? 0.15 : lifted ? 0.8 : 3.6, { ease: reduced ? "none" : "power1.inOut" });
    },

    resetLift() {
      stage.lift = 0;
      set({ lifted: false, revealed: 0 });
      wake(600);
    },

    showReplay() {
      get().selectDay(lastSettled(get().days));
      get().resetLift();
      get().toggleLift();
    },

    showLatest() {
      get().selectDay(get().days.length - 1);
    },

    setQuality(quality, chosen) {
      set({ quality, qualityChosen: chosen || get().qualityChosen });
      if (chosen) saveFlag("gt-quality", quality);
      wake();
    },

    set: (patch) => {
      set(patch);
      wake();
    },
  };
});

/** A day added after the test has one forecast: the one sealed before the auction, by the model of the time. */
export function shownModel(day: TerrainDay, chosen: ModelId): ModelId {
  return day.split === "live" && day.model ? day.model : chosen;
}

/** The forecast shown for the selected day: the chosen model's, or the one that came with the terrain. */
export function selectedForecast(s: Pick<State, "days" | "dayIndex" | "model" | "detail">) {
  const day = s.days[s.dayIndex];
  if (!day) return null;
  if (s.detail?.day === day.day) return s.detail.forecasts[shownModel(day, s.model)] ?? day.forecast;
  return day.forecast;
}
