import { create } from "zustand";
import { api, ApiError } from "../api/client.ts";
import type { Action, GameResult, GameStart } from "../api/types.ts";
import { simulate } from "../lib/battery.ts";
import { wake } from "../scene/stage.ts";
import { saveFlag, useStore } from "./store.ts";

export type Phase = "intro" | "starting" | "placing" | "sending" | "playing" | "result" | "gone";

export interface Score { played: number; beatAi: number; you: number; ai: number }
const EMPTY: Score = { played: 0, beatAi: 0, you: 0, ai: 0 };

function readScore(): Score {
  try { return { ...EMPTY, ...JSON.parse(localStorage.getItem("gt-score") ?? "{}") }; } catch { return EMPTY; }
}

interface GameState {
  phase: Phase;
  game: GameStart | null;
  actions: Action[];
  cursor: number;
  result: GameResult | null;
  /** hours revealed so far */
  shown: number;
  speed: 1 | 3;
  message: string | null;
  score: Score;
  start: () => Promise<void>;
  place: (hour: number, action: Action) => void;
  cycle: (hour: number) => void;
  applyPlan: (actions: Action[]) => void;
  play: () => Promise<void>;
  finish: () => void;
  resetScore: () => void;
}

const NEXT: Record<Action, Action> = { hold: "buy", buy: "sell", sell: "hold" };

export const useGame = create<GameState>((set, get) => ({
  phase: "intro",
  game: null,
  actions: [],
  cursor: 0,
  result: null,
  shown: 0,
  speed: 1,
  message: null,
  score: readScore(),

  async start() {
    set({ phase: "starting", message: null, result: null, shown: 0 });
    try {
      const game = await api.gameStart();
      set({ game, actions: game.hours.map(() => "hold" as Action), cursor: 0, phase: "placing" });
    } catch (error) {
      set({ phase: "intro", message: (error as Error).message });
      if (error instanceof ApiError && error.status === 0) useStore.getState().set({ status: "down" });
    }
    wake(1500);
  },

  place(hour, action) {
    const { actions, game, phase } = get();
    if (phase !== "placing" || !game || hour < 0 || hour >= actions.length) return;
    const next = actions.slice();
    next[hour] = action;
    const refused = action === "hold" ? null : simulate(next, game.battery).refused[hour];
    set({ actions: next, cursor: hour, message: refused });
    wake();
  },

  cycle(hour) {
    get().place(hour, NEXT[get().actions[hour]]);
  },

  applyPlan(actions) {
    if (get().phase === "placing") set({ actions, message: null });
    wake();
  },

  async play() {
    const { game, actions, phase } = get();
    if (phase !== "placing" || !game) return;
    set({ phase: "sending", message: null });
    try {
      const result = await api.gamePlay(game.game_id, actions);
      set({ result, shown: 0, phase: "playing" });
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 404 || status === 409) set({ phase: "gone", message: (error as Error).message });
      else set({ phase: "placing", message: (error as Error).message });
    }
    wake(1500);
  },

  finish() {
    const { result, phase, score } = get();
    if (phase !== "playing" || !result) return;
    const you = result.you.profit_gbp ?? 0;
    const ai = result.ai.profit_gbp ?? 0;
    const next = { played: score.played + 1, beatAi: score.beatAi + (you > ai ? 1 : 0), you: score.you + you, ai: score.ai + ai };
    saveFlag("gt-score", JSON.stringify(next));
    set({ phase: "result", shown: result.actual.length, score: next });
    wake(1500);
  },

  resetScore() {
    saveFlag("gt-score", JSON.stringify(EMPTY));
    set({ score: EMPTY });
  },
}));
