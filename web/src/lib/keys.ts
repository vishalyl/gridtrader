import type { Action } from "../api/types.ts";

export type GameKey = { place: Action } | { move: number } | "play" | null;

/** What a key does in the game. `on` says where the focus is: Space keeps its usual job, changing a focused hour. */
export function gameKey(key: string, on: "slot" | "control" | "page"): GameKey {
  if (key === "Enter") return on === "control" ? null : "play";
  if (key === "ArrowLeft") return { move: -1 };
  if (key === "ArrowRight") return { move: 1 };
  const place = ({ b: "buy", s: "sell", h: "hold", backspace: "hold" } as Record<string, Action>)[key.toLowerCase()];
  return place ? { place } : null;
}
