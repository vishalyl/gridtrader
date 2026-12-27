import type {
  Action, DayDetail, Drift, GameResult, GameStart, Health, Live, Meta, ModelId, Results, Terrain, Recent
} from "./types.ts";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** status 0 means the server could not be reached at all. */
async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new ApiError("The data server is not answering", 0);
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    const message = payload?.error?.message;
    // A dev proxy answers 500 or 502 with no body when the API is down.
    if (!message && response.status >= 500) throw new ApiError("The data server is not answering", 0);
    throw new ApiError(message ?? "The data server refused the request", response.status);
  }
  return (await response.json()) as T;
}

export const api = {
  health: () => request<Health>("/health"),
  meta: () => request<Meta>("/meta"),
  terrain: (days: number) => request<Terrain>(`/terrain?days=${days}`),
  day: (day: string, model?: ModelId) => request<DayDetail>(`/day/${day}${model ? `?model=${model}` : ""}`),
  live: () => request<Live>("/live"),
  results: () => request<Results>("/results"),
  recent: () => request<Recent>("/recent"),
  drift: () => request<Drift>("/drift"),
  gameStart: (seed?: number) => request<GameStart>("/game/start", seed === undefined ? {} : { seed }),
  gamePlay: (id: string, actions: Action[]) => request<GameResult>(`/game/${encodeURIComponent(id)}/play`, { actions }),
};
