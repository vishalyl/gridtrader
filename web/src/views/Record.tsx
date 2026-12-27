// The logbook: what was written before each gate, and how it turned out.
import { useEffect, useState } from "react";
import { api } from "../api/client.ts";
import type { Live, LiveRecord } from "../api/types.ts";
import { dayShort, duration, gbp, MODEL_NAMES, stampUk } from "../lib/format.ts";
import { useStore } from "../state/store.ts";
import { Page, useLoad } from "./Page.tsx";

function Sparkline({ record }: { record: LiveRecord }) {
  const f = record.forecast;
  const real = useStore((s) => s.days.find((d) => d.day === record.day)?.actual);
  const known = real?.length === f.q50.length && real.every((v): v is number => v !== null) ? real : null;
  const lo = Math.min(...f.q10, ...(known ?? []));
  const hi = Math.max(...f.q90, ...(known ?? []));
  const n = f.q50.length;
  const pt = (v: number, i: number) => `${(i / (n - 1)) * 300},${106 - ((v - lo) / Math.max(1, hi - lo)) * 102}`;
  return (
    <figure className="spark">
      <svg viewBox="0 0 300 110" preserveAspectRatio="none" role="img" aria-label={`Forecast from ${gbp(Math.min(...f.q50))} to ${gbp(Math.max(...f.q50))}`}>
        <polygon className="band" points={[...f.q90.map(pt), ...f.q10.map(pt).reverse()].join(" ")} />
        <polyline className="mid" points={f.q50.map(pt).join(" ")} />
        {known && <polyline className="real" points={known.map(pt).join(" ")} />}
      </svg>
      <figcaption>{known && <><b>Black</b>: the real price. </>}Blue: the guess, {gbp(Math.min(...f.q50))} to {gbp(Math.max(...f.q50))}. Shaded: its 80% range.</figcaption>
    </figure>
  );
}

function Entry({ record }: { record: LiveRecord }) {
  const [copied, setCopied] = useState(false);
  const f = record.forecast;
  const index = useStore((s) => s.days.findIndex((d) => d.day === record.day));
  const show = () => {
    const s = useStore.getState();
    s.setView("atlas");
    s.selectDay(index);
    s.resetLift();
    if (record.score) s.toggleLift();
  };
  const copy = () => void navigator.clipboard?.writeText(record.sha256).then(() => setCopied(true), () => setCopied(false));
  return (
    <article className="entry">
      <h3>
        {dayShort(record.day)}
        {record.lead_class === "early" && <span className="stamp">Early, older weather</span>}
      </h3>
      <p>Written {stampUk(record.created_utc)}. Gate {stampUk(record.gate_utc)}. <b>{duration(record.seconds_before_gate)} before the gate.</b></p>
      <p className="hash">
        <code>{record.sha256.slice(0, 12)}</code>
        <button className="link" onClick={copy} data-tip="Copy the full fingerprint of the record file.">{copied ? "Copied" : "Copy"}</button>
        <span className={record.chain_ok ? "ok" : "bad"}>{record.chain_ok ? "✓ chain intact" : "✗ chain broken"}</span>
        <span>{MODEL_NAMES[record.model] ?? record.model}</span>
      </p>
      <Sparkline record={record} />
      {record.score ? (
        <p className="scored">
          Off by <b>{gbp(record.score.mae, 2)}</b> on average; yesterday's prices would have been off by {gbp(record.score.baseline_mae, 2)}.
          {" "}{Math.round(record.score.coverage80 * f.q50.length)} of {f.q50.length} hours inside its range.
        </p>
      ) : (
        <p className="waiting">Waiting for the real prices. They are usually published in the early afternoon, UK time.</p>
      )}
      {index >= 0 && <button className="quiet" onClick={show} data-tip="Open this day on the 3D map.">{record.score ? "Watch it on the map" : "See it on the map"}</button>}
    </article>
  );
}

function Countdown({ live }: { live: Live }) {
  const [now, setNow] = useState(() => Date.now());
  const [skew] = useState(() => Date.parse(live.now_utc) - Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  const left = (Date.parse(live.next_gate_utc) - now - skew) / 1000;
  return (
    <p className="countdown">
      Next gate: <b>{stampUk(live.next_gate_utc)}</b> for delivery on {dayShort(live.next_delivery_day)}{left > 0 ? `, in ${duration(left)}` : ", now closed"}.
    </p>
  );
}

export function Record() {
  const meta = useStore((s) => s.meta);
  const { data, error } = useLoad(api.live);
  const scored = data?.records.filter((r) => r.score).length ?? 0;
  const items = data
    ? [
        ...data.records.map((r) => ({ day: r.day, at: r.created_utc, el: <Entry key={r.sha256 + r.created_utc} record={r} /> })),
        ...data.missed.map((m) => ({ day: m.day, at: "", el: (
          <article className="entry missed" key={`missed-${m.day}`}>
            <h3>{dayShort(m.day)} <span className="stamp red">Missed</span></h3>
            <p>{m.reason}</p>
          </article>
        ) })),
      ].sort((a, b) => b.day.localeCompare(a.day) || b.at.localeCompare(a.at))
    : [];
  return (
    <Page title="Did it come true?" lead="Forecasts written down before the auction closed, each sealed with a hash chained to the one before." error={error} loading={!data && !error}>
      {data && meta && (
        <>
          <Countdown live={data} />
          {scored < 30 && <p className="warn">{scored} scored {scored === 1 ? "day" : "days"}. Too few days to judge.</p>}
          {items.length ? <div className="logbook">{items.map((i) => i.el)}</div> : <p>No record has been written yet.</p>}
          <p className="fine">Times come from this PC and a server header. This is evidence, not proof. The record that counts is the last one written before the gate.</p>
        </>
      )}
    </Page>
  );
}
