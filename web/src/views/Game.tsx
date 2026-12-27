// Beat the AI. Only what /game/start returns is used before the day is played: no date, no real prices.
import { useEffect, useMemo, useRef, useState } from "react";
import { ledger, outlook, simulate } from "../lib/battery.ts";
import { dayLong, gbp } from "../lib/format.ts";
import { gameKey } from "../lib/keys.ts";
import { copyYesterday, suggest } from "../lib/plans.ts";
import { animate, stage } from "../scene/stage.ts";
import { useGame } from "../state/game.ts";
import { useStore } from "../state/store.ts";
import type { Action, GameResult } from "../api/types.ts";

const PLAY_SECONDS = 18;
const WORD: Record<Action, string> = { buy: "Buy", sell: "Sell", hold: "Hold" };
const ARROW: Record<Action, string> = { buy: "↓", sell: "↑", hold: "·" };
const RIVALS = [
  ["you", "You"], ["ai", "AI"], ["baseline", "Yesterday rule"], ["perfect", "Perfect"],
] as const;

const GOAL = "You have a battery. Buy power when it is cheap, sell it when it is dear.";

/** Drag a Buy or Sell block, from the tray or from one hour to another, and drop it on an hour. */
function useBlockDrag() {
  const [held, setHeld] = useState<{ action: Action; from: number | null; x: number; y: number; moved: boolean } | null>(null);
  const grab = (action: Action, from: number | null) => (e: React.PointerEvent) => {
    if (e.button > 0 || useGame.getState().phase !== "placing") return;
    setHeld({ action, from, x: e.clientX, y: e.clientY, moved: false });
  };
  useEffect(() => {
    if (!held) return;
    const slotAt = (e: PointerEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".slot");
      return el ? Number(el.dataset.hour) : null;
    };
    const move = (e: PointerEvent) => {
      const moved = held.moved || Math.hypot(e.clientX - held.x, e.clientY - held.y) > 8;
      if (!moved) return;
      setHeld({ ...held, x: e.clientX, y: e.clientY, moved });
      const over = slotAt(e);
      if (over !== null && over !== useGame.getState().cursor) {
        useGame.setState({ cursor: over });
        useStore.getState().set({});
      }
    };
    const drop = (e: PointerEvent) => {
      if (held.moved) {
        const to = slotAt(e);
        const g = useGame.getState();
        if (held.from !== null && to !== held.from) g.place(held.from, "hold");
        if (to !== null) g.place(to, held.action);
        // the click that follows a drag must not cycle the slot
        const eat = (c: Event) => c.stopPropagation();
        window.addEventListener("click", eat, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
      }
      setHeld(null);
    };
    const cancel = () => setHeld(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [held]);
  return { held, grab };
}

/** Drive the fog and the clock while the day plays out. */
function usePlayback() {
  const phase = useGame((s) => s.phase);
  const speed = useGame((s) => s.speed);
  const reduced = useStore((s) => s.reduced);
  // coming back to a game in progress: the fog stands where the game left it
  useEffect(() => { stage.lift = useGame.getState().shown; }, []);
  useEffect(() => {
    if (phase !== "playing" || reduced) return;
    const n = useGame.getState().result!.actual.length;
    const tween = animate({ lift: n }, ((n - stage.lift) / n) * (PLAY_SECONDS / speed), {
      ease: "none",
      onUpdate: () => {
        stage.until = performance.now() + 300;
        stage.invalidate();
        const shown = Math.min(n, Math.floor(stage.lift + 0.5));
        if (shown !== useGame.getState().shown) useGame.setState({ shown });
      },
      onComplete: () => useGame.getState().finish(),
    });
    return () => { tween.kill(); };
  }, [phase, speed, reduced]);
  useEffect(() => {
    if (phase === "placing" || phase === "intro" || phase === "starting") stage.lift = 0;
    if (phase === "result") animate({ lift: useGame.getState().result!.actual.length }, 0.15);
  }, [phase]);
}

function stepReveal() {
  const { shown, result, finish } = useGame.getState();
  const next = shown + 1;
  animate({ lift: next }, 0.15);
  useGame.setState({ shown: next });
  if (next >= result!.actual.length) finish();
}

function useKeys() {
  useEffect(() => {
    // the focus travels with the marked hour, so that the next key acts on the hour that looks chosen
    const go = (hour: number) => {
      const cursor = Math.min(useGame.getState().actions.length - 1, Math.max(0, hour));
      useGame.setState({ cursor });
      document.querySelector<HTMLElement>(`.slot[data-hour="${cursor}"]`)?.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      const g = useGame.getState();
      const at = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || g.phase !== "placing" || at.closest("input, select")) return;
      const key = gameKey(e.key, at.closest(".slot") ? "slot" : at.closest("button, summary, a") ? "control" : "page");
      if (!key) return;
      if (key === "play") void g.play();
      else if ("move" in key) go(g.cursor + key.move);
      else {
        g.place(g.cursor, key.place);
        go(g.cursor + 1);
      }
      e.preventDefault();
      useStore.getState().set({});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function Slots() {
  const { game, actions, cursor, phase, shown, result, cycle } = useGame();
  const { held, grab } = useBlockDrag();
  const strip = useRef<HTMLDivElement>(null);
  // a narrow screen shows part of the day: keep the suggested hour, then the hour being played, in view
  const median = game?.hint.forecast.q50;
  const wanted = phase === "placing" ? (median ? (suggest(median, actions)?.hour ?? null) : null) : phase === "playing" ? Math.max(0, shown - 1) : null;
  useEffect(() => {
    const box = strip.current;
    const slot = wanted === null ? null : box?.querySelector(`[data-hour="${wanted}"]`);
    if (!box || !slot) return;
    const b = box.getBoundingClientRect(), s = slot.getBoundingClientRect();
    box.scrollTo({ left: box.scrollLeft + s.left - b.left - (b.width - s.width) / 2, behavior: useStore.getState().reduced ? "auto" : "smooth" });
  }, [wanted]);
  const sim = useMemo(() => (game ? simulate(actions, game.battery) : null), [game, actions]);
  if (!game || !sim) return null;
  const locked = phase !== "placing";
  const next = locked ? null : suggest(game.hint.forecast.q50, actions);
  return (
    <>
    {!locked && (
      <div className="tray">
        <span>Drag a block onto an hour, or tap the hour.</span>
        {(["buy", "sell"] as const).map((a) => (
          <button key={a} className={`block ${a}`} onPointerDown={grab(a, null)} onClick={() => useGame.getState().place(useGame.getState().cursor, a)}
            data-tip={a === "buy" ? "Charge the battery in that hour, paying the price." : "Empty the battery in that hour, earning the price."}>
            {ARROW[a]} {WORD[a]} block
          </button>
        ))}
        {next && (
          <button className="suggestion" onClick={() => useGame.getState().place(next.hour, next.action)} data-tip="Based only on the AI's guess, which may be wrong.">
            {actions.every((a) => a === "hold") ? "First move" : "Next move"}: {next.action} at {game.labels_uk[next.hour]}, AI expects {gbp(game.hint.forecast.q50[next.hour])}. Do it
          </button>
        )}
      </div>
    )}
    {held?.moved && <div className={`block ghost ${held.action}`} style={{ left: held.x, top: held.y }}>{ARROW[held.action]} {WORD[held.action]}</div>}
    <div ref={strip} className="slots" role="group" aria-label="One token per hour">
      {actions.map((action, i) => {
        const refused = sim.refused[i];
        const revealed = result && i < shown;
        return (
          <button
            key={i}
            data-hour={i}
            className={`slot ${action} ${next?.hour === i ? "suggested" : ""} ${refused ? "refused" : ""} ${i === cursor && !locked ? "cursor" : ""} ${locked && i === shown - 1 && phase === "playing" ? "now" : ""}`}
            aria-label={`${game.labels_uk[i]}: ${WORD[action]}${refused ? `, ${refused}` : ""}`}
            title={refused ?? undefined}
            disabled={locked}
            onClick={() => cycle(i)}
            onPointerDown={action === "hold" ? undefined : grab(action, i)}
            onPointerEnter={() => {
              useGame.setState({ cursor: i });
              useStore.getState().set({});
            }}
            onFocus={() => { useGame.setState({ cursor: i }); useStore.getState().set({}); }}
          >
            <b>{ARROW[action]}</b>
            <span>{WORD[action]}</span>
            <small>{game.labels_uk[i].slice(0, 2)}</small>
            {revealed && <em>{gbp(result.actual[i])}</em>}
          </button>
        );
      })}
    </div>
    </>
  );
}

function Placing() {
  const { game, actions, message, applyPlan, play, phase } = useGame();
  if (!game) return null;
  const sim = simulate(actions, game.battery);
  const view = outlook(sim, game.hint.forecast, game.battery);
  const used = sim.applied.some((a) => a !== "hold");
  return (
    <div className="preview">
      <p className="expect" aria-live="polite">
        {used ? <>If the forecast is right: <b>{gbp(view.middle)}</b> <span>cautious {gbp(view.low)} · hopeful {gbp(view.high)}</span></> : "The battery holds two hours of power. Place your blocks, then play."}
      </p>
      <p className="warn" role="status">{message ?? "Energy left after the last hour is worth nothing."}</p>
      <div className="row">
        <button className="quiet" onClick={() => applyPlan(game.hours.map(() => "hold"))} data-tip="Take every block off the day.">Clear</button>
        <button className="quiet" onClick={() => applyPlan(copyYesterday(game.hint.yesterday, game.hours.length))} data-tip="Buy and sell at the hours that were cheap and dear the day before.">Yesterday's plan</button>
        <button className="action go" disabled={phase !== "placing"} onClick={() => void play()} data-tip="Uncover the real prices hour by hour and see who earns more.">Play the day</button>
      </div>
    </div>
  );
}

function Track({ result, shown }: { result: GameResult; shown: number }) {
  const values = RIVALS.flatMap(([id]) => result.cumulative[id]);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const at = (v: number) => ((v - min) / (max - min)) * 100;
  return (
    <ul className="track" aria-label="Profit so far">
      {RIVALS.map(([id, name]) => {
        const v = shown ? result.cumulative[id][shown - 1] : 0;
        const soc = shown ? result[id].soc_mwh[shown - 1] : 0;
        const energy = useGame.getState().game!.battery.energy_mwh;
        return (
          <li key={id} className={id}>
            <span className="gauge" title={`${soc.toFixed(2)} MWh stored`}><i style={{ height: `${(soc / energy) * 100}%` }} /></span>
            <span className="who">{name}</span>
            <b>{gbp(v)}</b>
            <span className="lane"><u style={{ left: `${at(0)}%` }} /><s style={{ left: `calc(${at(v)}% - ${(at(v) * 0.11).toFixed(1)}px)` }} /></span>
          </li>
        );
      })}
    </ul>
  );
}

function Playing() {
  const { result, shown, speed, finish } = useGame();
  const reduced = useStore((s) => s.reduced);
  if (!result) return null;
  return (
    <div className="preview">
      <p className="expect">Hour {shown} of {result.actual.length}</p>
      <div className="row">
        {reduced ? (
          <button className="action" onClick={stepReveal} data-tip="Uncover one more hour.">Next hour</button>
        ) : (
          <>
            <button className="quiet" aria-pressed={speed === 1} onClick={() => useGame.setState({ speed: 1 })} data-tip="Play the day at normal speed.">1x speed</button>
            <button className="quiet" aria-pressed={speed === 3} onClick={() => useGame.setState({ speed: 3 })} data-tip="Play the day three times faster.">3x speed</button>
          </>
        )}
        <button className="action" onClick={finish} data-tip="Go straight to the result.">{reduced ? "All at once" : "Skip"}</button>
      </div>
    </div>
  );
}

/** The server's notes on trades that could not be done in full, with the hour named. */
export const plainNotes = (notes: string[], labels: string[]): string =>
  notes.map((note) => {
    const [, block, rest] = /^block (\d+): (.*)$/.exec(note) ?? [null, null, note];
    const at = block ? labels[Number(block) - 1] : null;
    const left = /^only (.*) available$/.exec(rest)?.[1];
    return `${at ? `At ${at}: ` : ""}${left ? `the battery could sell only ${left}` : rest}.`;
  }).join(" ");

export function story(result: GameResult, labels: string[]): string {
  const sold = result.you.discharge_mw.some((v) => v > 0);
  const best = sold ? `Your best move was selling at ${labels[result.best_hour]} (${gbp(result.actual[result.best_hour])}).` : "You sold nothing.";
  const low = result.actual.indexOf(Math.min(...result.actual));
  const paid = Math.min(...result.actual.filter((_, i) => result.you.charge_mw[i] > 0)); // Infinity if nothing was bought
  const cheapest = `${labels[low]} (${gbp(result.actual[low])})`;
  const missed = paid === result.actual[low]
    ? " You bought at the cheapest price of the day."
    : paid - result.actual[low] < 1 ? ` You bought within £1 of the cheapest hour, ${cheapest}.` : ` The cheapest hour was ${cheapest}.`;
  return best + missed;
}

function Result() {
  const { result, game, start, score, resetScore } = useGame();
  const meta = useStore((s) => s.meta);
  const days = useStore((s) => s.days);
  if (!result || !game) return null;
  const [you, ai, base, perfect] = RIVALS.map(([id]) => result[id].profit_gbp ?? 0);
  const beat = you > ai;
  const inAtlas = days.findIndex((d) => d.day === result.day);
  const book = ledger(result.you, result.actual, game.battery);
  const show = () => {
    const s = useStore.getState();
    s.setView("atlas");
    s.selectDay(inAtlas);
  };
  return (
    <section className="result paper" aria-label="Result">
      {beat && <div className="rosette" aria-hidden="true"><span>Beat<br />the AI</span></div>}
      <div className="told">
      <p className="date">It was {dayLong(result.day)}.</p>
      <h2>You {you < 0 ? `lost ${gbp(-you)}` : `made ${gbp(you)}`}. The AI {ai < 0 ? `lost ${gbp(-ai)}` : `made ${gbp(ai)}`}. Perfect was {gbp(perfect)}.</h2>
      {beat && <p className="joy">The AI lost this one. Well traded.</p>}
      <p>{story(result, game.labels_uk)}</p>
      </div>
      <div className="books">
      <p className="fine">The yesterday rule made {gbp(base)}. You sold {gbp(book.sold)}, bought {gbp(book.bought)}, wear {gbp(book.wear)}. Simulated money{meta ? `, ${meta.battery.power_mw} MW and ${meta.battery.energy_mwh} MWh, no fees` : ""}.</p>
      {result.you.notes.length > 0 && <p className="fine">{plainNotes(result.you.notes, game.labels_uk)}</p>}
      </div>
      <div className="next">
      <div className="row">
        <button className="action" onClick={() => void start()} data-tip="A new hidden day, drawn at random.">Play another day</button>
        {inAtlas >= 0 && <button className="quiet" onClick={show} data-tip="Open this day on the 3D map of all days.">See this day on the map</button>}
      </div>
      <p className="score">
        Your sheet: {score.played} played, {score.beatAi} won against the AI, you {gbp(score.you)}, AI {gbp(score.ai)}.
        <button className="link" onClick={resetScore} data-tip="Set your running score back to zero.">Reset</button>
      </p>
      </div>
    </section>
  );
}

export function Game() {
  const { phase, game, result, shown, start, message, score } = useGame();
  usePlayback();
  useKeys();
  // a day is laid out straight away: nothing to read before the first move
  useEffect(() => {
    const g = useGame.getState();
    if (g.phase === "intro" && !g.message) void g.start();
  }, []);
  if (phase === "intro" || phase === "starting" || phase === "gone") {
    return (
      <section className="intro paper" aria-label="Play against the AI">
        <h2>{phase === "gone" ? "This day is finished" : "Play against the AI"}</h2>
        <p className="stamp">A simulated battery and simulated money</p>
        <p className="goal">{GOAL}</p>
        <p>You get a hidden past day: yesterday's real prices and the AI's guess in the fog. The date is hidden so that nobody can look it up.</p>
        {message && <p className="warn">{message}</p>}
        <button className="action go" disabled={phase === "starting"} onClick={() => void start()}>{phase === "gone" ? "Start a new day" : phase === "starting" ? "Laying out a day" : "Lay out a day"}</button>
        {score.played > 0 && <p className="fine">So far: {score.played} played, {score.beatAi} won against the AI.</p>}
      </section>
    );
  }
  if (!game) return null;
  return (
    <>
      <div className="game-head paper">
        <b>Play against the AI</b>
        <span>A hidden {game.hint.weekday} in {game.hint.month}</span> <em className="stamp">Simulated money</em>
        <span>{GOAL}</span>
        <small>The fog is the AI's guess. The thin line behind it is yesterday's real price. The date is hidden so that nobody can look it up.</small>
      </div>
      {(phase === "playing" || phase === "result") && result && <Track result={result} shown={shown} />}
      {phase === "result" && <Result />}
      <section className="dock paper" aria-label="Your plan">
        <Slots />
        {(phase === "placing" || phase === "sending") && <Placing />}
        {phase === "playing" && <Playing />}
      </section>
    </>
  );
}
