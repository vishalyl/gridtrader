// The map furniture: the plain-words card, tabs, legend, credits.
import { useState } from "react";
import { dayShort, gbp } from "../lib/format.ts";
import { lately, leadOver, verdict } from "../lib/verdict.ts";
import { splitName } from "../lib/story.ts";
import { LAND_BANDS, SEA } from "../lib/palette.ts";
import { saveFlag, selectedForecast, useStore, type View } from "../state/store.ts";

export const PITCH = "This AI guesses tomorrow's electricity prices, hour by hour. High ground means expensive.";

/** What the sheet is, what it just showed, and the one thing to press next. */
export function TitleBlock() {
  const days = useStore((s) => s.days);
  const index = useStore((s) => s.dayIndex);
  const forecast = useStore(selectedForecast);
  const revealed = useStore((s) => s.revealed);
  const setView = useStore((s) => s.setView);
  const showReplay = useStore((s) => s.showReplay);
  const showLatest = useStore((s) => s.showLatest);
  const recent = useStore((s) => s.recent);
  const scores = useStore((s) => s.scores);
  const splits = useStore((s) => s.meta?.splits);
  const champion = useStore((s) => s.scores?.champion ?? s.meta?.champion);
  const day = days[index];
  if (!day) return null;
  const of = (id: string) => scores?.rows.find((r) => r.model === id)?.mae;
  const whole = champion && of(champion) !== undefined && of("naive_d1") !== undefined ? leadOver(of(champion)!, of("naive_d1")!) : null;
  const scored = scores ? splitName(scores.period, splits).part : undefined;
  const settled = day.actual.some((v) => v !== null);
  const newestPriced = days[days.length - 1].actual.some((x) => x !== null);
  const v = forecast && settled ? verdict(days, index, forecast, revealed) : null;
  const top = forecast ? forecast.q50.indexOf(Math.max(...forecast.q50)) : -1;
  return (
    <header className="title-block paper">
      <h1>GridTrader <small>Great Britain</small></h1>
      <p className="pitch">{PITCH}</p>
      <div className="verdict" aria-live="polite">
        {!forecast && <p>No forecast was made for {dayShort(day.day)}.</p>}
        {forecast && !settled && (
          <p><b>{dayShort(day.day)}: not out yet.</b> The AI expects the highest price around {day.labels_uk[top]}, about {gbp(forecast.q50[top])}. The fog is how unsure it is.</p>
        )}
        {v && (v.hours === 0 ? (
          <p><b>{dayShort(day.day)}, replayed.</b> The fog hides what really happened. Pull it off.</p>
        ) : (
          <>
            <p className="kicker">{dayShort(day.day)}, replayed<span className="wide">: {v.hours < v.total ? `${v.hours} of ${v.total} hours shown` : "all hours shown"}</span></p>
            <p className="result-line">The AI was off by <b>{gbp(v.mae)}</b> on average.</p>
            <p className="inside"><b>{v.hours - v.misses} of {v.hours}</b> hours inside its range{v.copyMae !== null && <span className="narrow">. Copying the day before: {gbp(v.copyMae)}</span>}</p>
            {recent && (
              <p className="recent">{lately(leadOver(recent.all.mae_model, recent.all.mae_naive_d1), whole, scored === "test" ? "the whole test" : "the months it was tuned on")}</p>
            )}
            <p className="fine">
              {day.split === "live" && "This guess was sealed before the auction. "}
              {v.copyMae !== null && `Just copying the day before: ${gbp(v.copyMae)}. `}
              {v.misses ? "Red flags mark the misses. " : ""}Prices are per megawatt hour.
            </p>
          </>
        ))}
      </div>
      <div className="row">
        <button className="action main" onClick={() => setView("game")} data-tip="Run a pretend battery on a hidden day and try to earn more than the AI.">Play against the AI</button>
        {index === days.length - 1
          ? <button className="quiet" onClick={showReplay} data-tip={newestPriced ? "Put the fog back and watch it lift off this day once more." : "Go to the last day with real prices and watch the fog lift."}>{newestPriced ? "Watch it again" : "Check a past day"}</button>
          : <button className="quiet" onClick={showLatest} data-tip="The newest forecast, made before the auction closed.">{newestPriced ? "See the newest day" : "See tomorrow"}</button>}
      </div>
    </header>
  );
}

const TABS: [View, string, string, string][] = [
  ["atlas", "Tomorrow's forecast", "Forecast", "The map of prices, with the newest forecast at the front."],
  ["game", "Play against the AI", "Play", "Buy low, sell high with a pretend battery on a hidden day."],
  ["record", "Did it come true?", "Check", "Forecasts written down in advance, then scored against real prices."],
  ["how", "How it works", "How", "Data, models and honest scores, for engineers."],
  ["flat", "Simple 2D view", "2D", "The same numbers as a flat chart and table."],
];

export function Tabs() {
  const view = useStore((s) => s.view);
  const replaying = useStore((s) => s.dayIndex !== s.days.length - 1);
  const newestPriced = useStore((s) => s.days[s.days.length - 1]?.actual.some((v) => v !== null) ?? false);
  const setView = useStore((s) => s.setView);
  const showLatest = useStore((s) => s.showLatest);
  const webgl = useStore((s) => s.webgl);
  const [open, setOpen] = useState(false);
  return (
    <nav className="tabs" aria-label="Sections">
      {TABS.map(([id, label, short, tip]) => (
        <button key={id} className="tab" data-tip={tip} aria-current={view === id && !(id === "atlas" && replaying && !newestPriced) ? "page" : undefined}
          onClick={() => { setOpen(false); if (id === "atlas") showLatest(); setView(id); }}>
          <span className="wide">{id === "atlas" && newestPriced ? "Price map" : label}</span>
          <span className="narrow">{id === "atlas" && newestPriced ? "Map" : short}</span>
        </button>
      ))}
      <button className="tab minor" disabled={!webgl} data-tip="Four short steps you try yourself." onClick={() => { setOpen(false); setView("atlas"); useStore.getState().set({ tour: 0 }); }}>Tour</button>
      <button className="tab minor" aria-expanded={open} data-tip="Motion, quality and keyboard keys." onClick={() => setOpen(!open)}>Settings</button>
      {open && <Settings />}
    </nav>
  );
}

function Settings() {
  const { reduced, quality, stepped, set, setQuality } = useStore();
  return (
    <div className="settings paper">
      <label>
        <input type="checkbox" checked={reduced} onChange={(e) => { saveFlag("gt-reduced", e.target.checked ? "1" : "0"); set({ reduced: e.target.checked }); }} />
        Reduced motion
      </label>
      <label>
        <input type="checkbox" checked={quality === "low"} onChange={(e) => setQuality(e.target.checked ? "low" : "high", true)} />
        Low quality (faster)
      </label>
      <label>
        <input type="checkbox" checked={stepped} onChange={(e) => set({ stepped: e.target.checked })} />
        True hourly steps <kbd>S</kbd>
      </label>
      <p>Keys on the map: ← → hour, ↑ ↓ day, L lift the fog, R reset the view. In the game: ← → hour, B buy, S sell, H hold, Space changes the marked hour, Enter plays the day.</p>
    </div>
  );
}

export function Legend() {
  const stepped = useStore((s) => s.stepped);
  const negative = useStore((s) => s.days.some((d) => d.actual.some((v) => v !== null && v < 0)));
  const [open, setOpen] = useState(() => window.innerHeight > 900 && window.innerWidth > 1400);
  return (
    <section className={`legend paper ${open ? "open" : ""}`} aria-label="Legend">
      <button className="fold" aria-expanded={open} onClick={() => setOpen(!open)} data-tip="What the colours and lines mean.">What you see {open ? "▾" : "▸"}</button>
      {open && (
        <div>
          <ul className="keys">
            <li><i className="k-real" />Black line: the real price</li>
            <li><i className="k-pencil" />Blue line: the AI's guess</li>
            <li><i className="k-fog" />Fog: where it expects 8 in 10 hours. Thicker means less sure</li>
            <li><i className="k-flag" />Flag: the price escaped the fog</li>
            <li><i className="k-day" />Red line: the day shown</li>
            {negative && <li><i style={{ background: SEA[1] }} />Water: price below £0</li>}
          </ul>
          <p className="what">Height and colour: £ per MWh</p>
          <ul className="bands">
            {LAND_BANDS.map((b) => (
              <li key={b.label}><i style={{ background: b.colour }} />{b.label}</li>
            ))}
          </ul>
          <p className="fine">{stepped ? "True hourly steps." : "Smoothed between hours."} Front margin: wind strokes, solar wash.</p>
        </div>
      )}
    </section>
  );
}

export function Credits() {
  const meta = useStore((s) => s.meta);
  const view = useStore((s) => s.view);
  return (
    <footer className="credits">
      <span className="stamp">Simulated money</span>
      {view !== "game" && <span className="stamp">Real prices, replayed</span>}
      <span className="attribution">{meta?.attributions.join(" · ") ?? ""}</span>
    </footer>
  );
}

export function TestBanner() {
  const test = useStore((s) => s.meta?.test_data);
  if (!test) return null;
  return <div className="test-banner" role="alert">TEST DATA · invented prices, not the market</div>;
}
