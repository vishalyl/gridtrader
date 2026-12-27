import { useEffect, useState } from "react";
import { useStore } from "../state/store.ts";

export const START_COMMAND = "uv run uvicorn gridtrader.api.main:app --host 127.0.0.1 --port 8102";

export function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="state loading" role="status">
      <svg viewBox="0 0 600 260" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path key={i} style={{ animationDelay: `${i * 0.18}s` }} d={`M20 ${60 + i * 34} C 110 ${50 + i * 34}, 160 ${10 + i * 36}, 250 ${52 + i * 32} S 390 ${20 + i * 34}, 450 ${40 + i * 32} S 540 ${70 + i * 30}, 580 ${56 + i * 34}`} />
        ))}
      </svg>
      <p>{slow ? "Still reading the prices" : "Drawing the sheet"}</p>
    </div>
  );
}

export function Trouble() {
  const { status, message, meta, load } = useStore();
  if (status !== "down" && status !== "error") return null;
  return (
    <div className={`state trouble ${meta ? "over" : ""}`} role="alert">
      <div className="paper">
        <h2>{status === "down" ? "The data server is not answering" : "The sheet could not be drawn"}</h2>
        {status === "down" ? (
          <>
            <p>{meta ? "The last sheet stays on the table. " : ""}Start the server in the project folder, then retry:</p>
            <code>{START_COMMAND}</code>
          </>
        ) : <p>{message}</p>}
        <button className="action" onClick={() => void load()}>Retry</button>
      </div>
    </div>
  );
}

export function Notice() {
  const notice = useStore((s) => s.notice);
  const set = useStore((s) => s.set);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => set({ notice: null }), 7000);
    return () => clearTimeout(t);
  }, [notice, set]);
  return notice ? <div className="notice paper" role="status">{notice}</div> : null;
}
