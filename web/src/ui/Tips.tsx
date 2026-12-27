// One plain line about any control with data-tip: on hover, keyboard focus and long press.
import { useEffect, useState } from "react";
import { useGame } from "../state/game.ts";

interface Tip { text: string; x: number; y: number; above: boolean }

export function Tips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const phase = useGame((s) => s.phase);
  useEffect(() => setTip(null), [phase]);
  useEffect(() => {
    let press = 0;
    // a control that appears under a resting mouse says nothing until the mouse moves
    let last = { x: -1, y: -1 };
    let resting = false;
    const show = (target: EventTarget | null) => {
      const el = (target as Element | null)?.closest?.("[data-tip]") as HTMLElement | null;
      if (!el) return setTip(null);
      const box = el.getBoundingClientRect();
      const above = box.bottom > window.innerHeight - 110;
      const x = Math.min(Math.max(box.left + box.width / 2, 150), window.innerWidth - 150);
      setTip({ text: el.dataset.tip!, x, y: above ? box.top - 8 : box.bottom + 8, above });
    };
    const hovers = (e: PointerEvent) => e.pointerType === "mouse" && matchMedia("(hover: hover)").matches;
    const over = (e: PointerEvent) => {
      if (!hovers(e)) return;
      resting = e.clientX === last.x && e.clientY === last.y;
      if (resting) setTip(null);
      else show(e.target);
    };
    const move = (e: PointerEvent) => {
      const moved = e.clientX !== last.x || e.clientY !== last.y;
      last = { x: e.clientX, y: e.clientY };
      if (!resting || !moved || !hovers(e)) return;
      resting = false;
      show(e.target);
    };
    const down = (e: PointerEvent) => {
      setTip(null);
      if (e.pointerType !== "mouse") press = window.setTimeout(() => show(e.target), 550);
    };
    const up = () => window.clearTimeout(press);
    const focus = (e: FocusEvent) => { if ((e.target as Element).matches(":focus-visible")) show(e.target); };
    const hide = () => setTip(null);
    document.addEventListener("pointerover", over);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    return () => {
      up();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
    };
  }, []);
  return tip ? <div className={`tip ${tip.above ? "above" : ""}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div> : null;
}
