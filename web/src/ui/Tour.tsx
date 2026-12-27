// Four steps that make the visitor do things in the live scene. Skippable, replayable.
import { useEffect, useRef } from "react";
import { lastSettled } from "../lib/verdict.ts";
import { saveFlag, useStore } from "../state/store.ts";

const STOPS = [
  { say: "Grab the fog at the front and pull it right. Watch the real price come up.", done: "That is how close the AI was." },
  { say: "Now drag along the hour bar, or along the ridge, to read any hour.", done: "Height and colour are the price." },
  { say: "This is the newest forecast. While no real price is out, the fog stays.", done: "" },
  { say: "Your turn: buy cheap, sell dear, and try to beat the AI.", done: "" },
];
/** Step 3 when the newest day already has its real prices: there is no waiting forecast to show. */
const PICK_DAY = { say: "Every bar down here is a day. Drag along them to pick another one.", done: "A new day, a new guess." };
const TARGETS = [".fog-handle", ".hour-ruler", ".title-block .verdict", ".title-block .main"];

export function Tour() {
  const step = useStore((s) => s.tour);
  const set = useStore((s) => s.set);
  const hour = useStore((s) => s.hour);
  const revealed = useStore((s) => s.revealed);
  const dayIndex = useStore((s) => s.dayIndex);
  const newestPriced = useStore((s) => s.days[s.days.length - 1]?.actual.some((v) => v !== null) ?? false);
  const start = useRef(0);
  const startDay = useRef(0);

  useEffect(() => {
    if (step === null) return;
    const s = useStore.getState();
    if (step === 0) {
      s.selectDay(lastSettled(s.days));
      s.resetLift();
    }
    if (step === 2) s.showLatest();
    start.current = useStore.getState().hour;
    startDay.current = useStore.getState().dayIndex;
    const el = document.querySelector(step === 2 && newestPriced ? ".day-row" : TARGETS[step]);
    el?.classList.add("tour-target");
    return () => el?.classList.remove("tour-target");
  }, [step, newestPriced]);

  if (step === null) return null;
  const day = useStore.getState().days[useStore.getState().dayIndex];
  const done = (step === 0 && revealed >= (day?.hours.length ?? 24) * 0.6) || (step === 1 && hour !== start.current) || (step === 2 && newestPriced && dayIndex !== startDay.current);
  const stop = step === 2 && newestPriced ? PICK_DAY : STOPS[step];
  const last = step === STOPS.length - 1;
  const close = () => { saveFlag("gt-toured", "1"); set({ tour: null }); };
  return (
    <div className="tour paper" role="dialog" aria-label="Guided tour">
      <p className="count">Step {step + 1} of {STOPS.length}</p>
      <p className="say">{done ? `✓ ${stop.done}` : stop.say}</p>
      <div>
        <button className="action" onClick={() => { if (last) { close(); useStore.getState().setView("game"); } else set({ tour: step + 1 }); }}>{last ? "Play against the AI" : "Next"}</button>
        <button className="quiet" onClick={close}>{last ? "Close" : "Skip tour"}</button>
      </div>
    </div>
  );
}
