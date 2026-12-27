import { lazy, Suspense, useEffect } from "react";
import { hasWebGL2 } from "./lib/webgl.ts";
import { useGame } from "./state/game.ts";
import { selectedForecast, useStore } from "./state/store.ts";
import { Credits, Legend, Tabs, TestBanner, TitleBlock } from "./ui/Chrome.tsx";
import { BatteryNotes, FieldNotes } from "./ui/FieldNotes.tsx";
import { Ruler } from "./ui/Ruler.tsx";
import { Tips } from "./ui/Tips.tsx";
import { Loading, Notice, Trouble } from "./ui/States.tsx";
import { Tour } from "./ui/Tour.tsx";
import { Flat } from "./views/Flat.tsx";
import { Game } from "./views/Game.tsx";
import { How } from "./views/How.tsx";
import { Record } from "./views/Record.tsx";

// fetched beside the data, not after it: the map appears sooner
const sceneCode = import("./scene/Scene.tsx");
const Scene = lazy(() => sceneCode);

function useKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const target = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || target.closest("select, input, textarea")) return;
      if (e.key === "Escape") { s.set({ tour: null, hover: null }); return; }
      if (s.view !== "atlas" || s.opening) return;
      const key = e.key.toLowerCase();
      if (e.key === "ArrowLeft") s.set({ hover: null, hour: Math.max(0, s.hour - 1) });
      else if (e.key === "ArrowRight") { s.set({ hover: null }); s.setHour(s.hour + 1); }
      else if (e.key === "ArrowUp") s.selectDay(s.dayIndex - 1);
      else if (e.key === "ArrowDown") s.selectDay(s.dayIndex + 1);
      else if (key === "l") { if (s.days[s.dayIndex]?.actual.some((v) => v !== null) && selectedForecast(s)) s.toggleLift(); }
      else if (key === "r") window.dispatchEvent(new Event("gt-reset"));
      else if (key === "s") s.set({ stepped: !s.stepped });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export default function App() {
  const view = useStore((s) => s.view);
  const status = useStore((s) => s.status);
  const webgl = useStore((s) => s.webgl);
  const opening = useStore((s) => s.opening);
  const reduced = useStore((s) => s.reduced);
  const load = useStore((s) => s.load);
  const set = useStore((s) => s.set);
  const hasResult = useGame((s) => s.phase === "result");
  useKeys();
  useEffect(() => {
    if (!hasWebGL2()) set({ webgl: false, view: "flat", opening: false });
    void load();
  }, [load, set]);
  const ready = useStore((s) => s.days.length > 0);
  const scene = webgl && ready && view !== "flat";
  return (
    <div className={`app view-${view} ${status === "down" ? "faded" : ""} ${reduced ? "reduced" : ""} ${opening ? "opening" : ""} ${hasResult ? "has-result" : ""}`}>
      <TestBanner />
      {scene && (
        <Suspense fallback={<Loading />}>
          <Scene />
        </Suspense>
      )}
      {status === "loading" && <Loading />}
      {ready && (
        <>
          <div className="chrome">
            {view === "atlas" && <TitleBlock />}
            <Tabs />
            {view === "atlas" && (
              <>
                <FieldNotes />
                <Ruler />
                <Legend />
              </>
            )}
            {view === "game" && <Game />}
            {view === "record" && <Record />}
            {view === "how" && <How />}
            {view === "flat" && <><Flat /><div className="flat-battery paper"><BatteryNotes /></div></>}
            <Credits />
          </div>
          <Tour />
        </>
      )}
      <Trouble />
      <Notice />
      <Tips />
    </div>
  );
}
