import { useEffect, useState, type ReactNode } from "react";
import { ApiError } from "../api/client.ts";
import { useStore } from "../state/store.ts";

export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    load().then(
      (d) => alive && setData(d),
      (e: Error) => {
        if (!alive) return;
        setError(e.message);
        if (e instanceof ApiError && e.status === 0) useStore.getState().set({ status: "down" });
      },
    );
    return () => { alive = false; };
  }, [load]);
  return { data, error };
}

export function Page({ title, lead, error, loading, wide, children }: { title: string; lead: string; error?: string | null; loading?: boolean; wide?: boolean; children?: ReactNode }) {
  return (
    <main className={`page paper ${wide ? "wide-page" : ""}`}>
      <h2>{title}</h2>
      <p className="lead">{lead}</p>
      {loading && <p role="status">Reading</p>}
      {error && <p className="warn" role="alert">{error}</p>}
      {children}
    </main>
  );
}
