// Marginal notes for the chosen hour: three large numbers, the rest behind "More".
import { useState } from "react";
import { dayShort, gbp, MODEL_NAMES, stampUk } from "../lib/format.ts";
import { ledger } from "../lib/battery.ts";
import { sameHourBefore } from "../lib/story.ts";
import { selectedForecast, shownModel, useStore } from "../state/store.ts";
import type { ModelId } from "../api/types.ts";

const ASOF_NAMES: Record<string, string> = {
  price: "Past prices", weather: "Weather forecast", embedded: "Wind and solar forecast", demand: "Demand forecast", calendar: "Calendar",
};

function ModelPicker() {
  const { health, model: chosen, setModel, detail, days, dayIndex } = useStore();
  const day = days[dayIndex];
  if (!health || !day) return null;
  const model = shownModel(day, chosen);
  if (day.split === "live") return <p className="picker">Guess sealed before the auction by {MODEL_NAMES[model] ?? model}.</p>;
  const all: ModelId[] = [...health.models, ...(Object.keys(MODEL_NAMES) as ModelId[]).filter((m) => health.missing.includes(m))];
  const mae = detail?.mae[model];
  return (
    <label className="picker" data-tip="Swap the forecasting method and watch the fog change.">
      <span>Who is guessing</span>
      <select value={model} onChange={(e) => setModel(e.target.value as ModelId)}>
        {all.map((m) => (
          <option key={m} value={m} disabled={!health.models.includes(m)}>
            {MODEL_NAMES[m] ?? m}{health.models.includes(m) ? "" : " (not trained)"}
          </option>
        ))}
      </select>
      {mae !== undefined && <small>Off by {gbp(mae, 2)} on average this day</small>}
    </label>
  );
}

export function BatteryNotes() {
  const { detail, meta, days, dayIndex, hour } = useStore();
  const day = days[dayIndex];
  if (!detail || !meta || !day || detail.day !== day.day) return null;
  const plan = detail.plan;
  const settled = day.actual.every((v) => v !== null);
  const book = ledger(plan, settled ? day.actual : selectedForecast(useStore.getState())?.q50 ?? [], meta.battery);
  const charge = plan.charge_mw[hour] ?? 0;
  const out = plan.discharge_mw[hour] ?? 0;
  return (
    <section className="battery-notes" aria-label="Battery">
      <h3>The AI's battery <small>simulated money</small></h3>
      <p className="now">
        {charge > 0.001 ? <b className="buy">↓ Buying</b> : out > 0.001 ? <b className="sell">↑ Selling</b> : <b>Waiting</b>}
        <span>{(plan.soc_mwh[hour] ?? 0).toFixed(1)} of {meta.battery.energy_mwh} MWh stored</span>
      </p>
      <p className="ledger">Over this day it {settled ? "made" : "expects"} <b>{gbp(book.total)}</b>.</p>
      {settled && detail.perfect_plan?.profit_gbp != null && (
        <p className="fine">Knowing every price would have made {gbp(detail.perfect_plan.profit_gbp)}. A simple rule made {gbp(detail.baseline_plan.profit_gbp)}.</p>
      )}
      <p className="fine">Sold {gbp(book.sold)}, bought {gbp(book.bought)}, wear {gbp(book.wear)}. Assumes {meta.battery.power_mw} MW, {meta.battery.energy_mwh} MWh, {Math.round((1 - meta.battery.efficiency) * 100)}% lost per round trip, no fees.</p>
    </section>
  );
}

export function FieldNotes() {
  const { days, dayIndex, hour, lifted, toggleLift, detail, detailError, revealed } = useStore();
  const forecast = useStore(selectedForecast);
  const [open, setOpen] = useState(false);
  const day = days[dayIndex];
  if (!day) return null;
  const settled = day.actual.some((v) => v !== null);
  const shown = !forecast || hour < revealed;
  const actual = day.actual[hour];
  const real = shown && settled;
  const before = sameHourBefore(days, dayIndex, hour);
  return (
    <aside className={`notes paper ${open ? "open" : ""}`} aria-label="The chosen hour">
      <button className="sheet-grip" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Close ▾" : "More ▴"}</button>
      <h2>{dayShort(day.day)}, {day.labels_uk[hour]}</h2>
      <div className="big" aria-live="polite">
        <span>{real ? "Real price" : "AI's guess"}</span>
        <b>{real ? (actual === null ? "none" : gbp(actual)) : forecast ? gbp(forecast.q50[hour]) : "none"}</b>
      </div>
      {forecast && (
        <p className="guess">
          {real ? <>AI guessed <b>{gbp(forecast.q50[hour])}</b>. </> : null}
          Likely between <b>{gbp(forecast.q10[hour])}</b> and <b>{gbp(forecast.q90[hour])}</b>.
        </p>
      )}
      {!forecast && <p className="warn">No forecast was made for this day.</p>}
      {detailError && <p className="warn">{detailError}</p>}
      {forecast && settled ? (
        <button className="action lift" onClick={toggleLift} data-tip={lifted ? "Hide the real prices again." : "The fog is the AI's guess. Lifting it shows what really happened. You can also drag it."}>
          {lifted ? "Put the fog back" : "Lift the fog: show the real prices"}
        </button>
      ) : (
        !settled && <p className="warn">Real prices appear after the auction, later today.</p>
      )}
      {/* on a phone the sheet's own button opens these at once */}
      <details open={open}>
        <summary data-tip="Other numbers, the battery, and what the AI was allowed to know.">More</summary>
        <p className="guess">Same hour the day before: <b>{before === null ? "n/a" : gbp(before, 2)}</b></p>
        <ModelPicker />
        <BatteryNotes />
        {detail && detail.day === day.day && (
          <>
            <h3 className="asof-title">What the AI knew, and when</h3>
            <ul className="asof">
              {Object.entries(detail.asof).map(([key, at]) => (
                <li key={key}><span>{ASOF_NAMES[key] ?? key}</span><b>{stampUk(at)}</b></li>
              ))}
              <li className="gate"><span>Auction closed</span><b>{stampUk(detail.gate_utc)}</b></li>
            </ul>
          </>
        )}
      </details>
    </aside>
  );
}
