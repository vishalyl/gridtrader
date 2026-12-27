// The printed plate for engineers: how a forecast is made, what was known when, and how good it was.
import { useState } from "react";
import { api } from "../api/client.ts";
import type { ExtraRun, Recent, ResultRow } from "../api/types.ts";
import { gbp, MODEL_NAMES, stampUk } from "../lib/format.ts";
import { useStore } from "../state/store.ts";
import { lately, leadOver } from "../lib/verdict.ts";
import { splitName } from "../lib/story.ts";
import { DotPlot, LineChart } from "./charts.tsx";
import { Page, useLoad } from "./Page.tsx";

const STEPS = [
  { id: "Sources", note: "Past auction prices and grid forecasts from National Energy SO, and ECMWF weather runs from Open-Meteo, each kept with the time it was issued." },
  { id: "Features", note: "A value may be used for delivery day D only if it was issued by 06:59 UTC on the day before. A test poisons every later value and checks that nothing changes." },
  { id: "Models", note: "Every model predicts seven quantiles per hour. Simple rules such as the same hour yesterday are scored beside them." },
  { id: "Calibration", note: "Conformalised quantile regression widens or narrows the ranges using the last 60 days of errors, so that the 80% range should hold about 80% of hours." },
  { id: "Battery", note: "A mixed integer optimiser plans a 1 MW, 2 MWh battery on the middle forecast and settles it at the real price. The money is simulated." },
  { id: "Record", note: "Before the gate, the forecast is written to disk with a hash chained to the previous record. It is scored when prices arrive." },
];

function River() {
  const [step, setStep] = useState(0);
  const detail = useStore((s) => s.detail);
  const model = useStore((s) => s.model);
  const hour = useStore((s) => s.hour);
  const f = detail?.forecasts[model];
  const example = [
    detail && `Delivery ${detail.day}, issued: ${Object.entries(detail.asof).map(([k, v]) => `${k} ${stampUk(v)}`).join("; ")}`,
    detail && `Gate for this day: ${stampUk(detail.gate_utc)}. Latest input: ${stampUk(Object.values(detail.asof).sort().pop() ?? detail.gate_utc)}`,
    f && `${detail.labels_uk[hour]}: ${(["q05", "q10", "q25", "q50", "q75", "q90", "q95"] as const).map((q) => `${q} ${gbp(f[q][hour], 1)}`).join("  ")}`,
    f && `${detail.labels_uk[hour]}: 80% range ${gbp(f.q10[hour], 1)} to ${gbp(f.q90[hour], 1)}, real price ${gbp(detail.actual[hour], 1)}`,
    detail && `Planned: ${detail.plan.charge_mw.reduce((a, b) => a + b, 0).toFixed(2)} MWh bought, ${detail.plan.discharge_mw.reduce((a, b) => a + b, 0).toFixed(2)} MWh sold, expected ${gbp(detail.plan.expected_profit_gbp, 2)}`,
    detail && "Open 'Did it come true?' for the sealed entries.",
  ][step];
  return (
    <section>
      <h3>From sources to record</h3>
      <div className="river" role="tablist">
        {STEPS.map((s, i) => (
          <button key={s.id} role="tab" aria-selected={i === step} onClick={() => setStep(i)} data-tip="Show this step, with a real row.">{s.id}</button>
        ))}
      </div>
      <p>{STEPS[step].note}</p>
      {example && <p className="example"><span>A real row</span> {example}</p>}
    </section>
  );
}

// Hours in UTC on the day before delivery. Times from the project's source checks.
const SOURCES = [
  { at: 0, name: "ECMWF weather run", when: "00:00", used: true },
  { at: 6, name: "Embedded wind and solar forecast", when: "06:00", used: true },
  { at: 8.67, name: "Day-ahead wind forecast", when: "about 08:40", used: false },
  { at: 11.5, name: "One-day-ahead demand forecast", when: "about 11:00 to 12:00", used: false },
];

function GateLine() {
  const x = (h: number) => 20 + (h / 13) * 560;
  return (
    <section>
      <h3>The gate: what could be known</h3>
      <svg className="chart gate-line" viewBox="0 0 620 210" role="img" aria-label="Sources by issue time. Those issued too late are red and not used.">
        <line className="axis" x1="20" x2="600" y1="170" y2="170" />
        {[0, 3, 6, 9, 12].map((h) => <text key={h} x={x(h)} y="190" textAnchor="middle">{String(h).padStart(2, "0")}:00</text>)}
        <text x="600" y="206" textAnchor="end">UTC, the day before delivery</text>
        <line className="cut" x1={x(6.98)} x2={x(6.98)} y1="8" y2="170" />
        <text className="cut-name" x={x(6.98) - 6} y="18" textAnchor="end">our cut-off 06:59</text>
        <line className="gate" x1={x(9.83)} x2={x(9.83)} y1="8" y2="170" />
        <text className="gate-name" x={x(9.83) + 6} y="18">gate 09:50 UK</text>
        {SOURCES.map((s, i) => (
          <g key={s.name} className={s.used ? "used" : "unused"}>
            <circle cx={x(s.at)} cy={48 + i * 32} r="6" />
            {["halo", ""].map((layer) => (
              <text key={layer} className={layer} aria-hidden={layer === "halo"} x={x(s.at) + (s.at > 8 ? -10 : 10)} y={48 + i * 32 + 4} textAnchor={s.at > 8 ? "end" : "start"}>{`${s.name}, ${s.when}${s.used ? "" : ": too late"}`}</text>
            ))}
          </g>
        ))}
      </svg>
      <ul className="gate-list">
        {SOURCES.map((x) => <li key={x.name} className={x.used ? "" : "unused"}><b>{x.when}</b> {x.name}{x.used ? "" : ": too late, not used"}</li>)}
        <li><b>06:59</b> our cut-off</li>
        <li><b>09:50 UK</b> the auction closes</li>
      </ul>
      <p className="fine">In red: issued after our cut-off. Not used, so the backtest cannot see the future.</p>
    </section>
  );
}

const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });

/** The latest settled days, and what changed in them. Every figure comes from /api/recent. */
function Lately({ recent, whole, period, name }: { recent: Recent; whole: number | null; period: string; name: (m: string) => string }) {
  const months = Object.entries(recent.by_month).sort(([a], [b]) => a.localeCompare(b));
  const low = months.reduce((worst, m) => (m[1].bias_lgbm < worst[1].bias_lgbm ? m : worst), months[0]);
  const lead = leadOver(recent.all.mae_model, recent.all.mae_naive_d1);
  return (
    <section>
      <h3>{whole !== null && whole - lead > 0.08 ? "Why it got worse" : "The latest days"}</h3>
      <p className="recent-note"><b>{lately(lead, whole, period)}</b> Over {recent.all.days} days ({recent.window[0]} to {recent.window[1]}), average price {gbp(recent.all.price_mean)}.</p>
      <div className="scroll">
        <table className="lately">
          <thead><tr><th>Month</th><th className="wide">Days</th><th>{name(recent.model)} missed by</th><th>Copying missed by</th><th>So the {name(recent.model)} was</th><th className="wide">LightGBM alone</th></tr></thead>
          <tbody>
            {months.map(([month, m]) => (
              <tr key={month}>
                <th>{monthName(month)}</th><td className="wide">{m.days}</td><td>{gbp(m.mae_model, 2)}</td><td>{gbp(m.mae_naive_d1, 2)}</td>
                <td>{Math.round(Math.abs(leadOver(m.mae_model, m.mae_naive_d1)) * 100)}% {m.mae_model <= m.mae_naive_d1 ? "better" : "worse"}</td><td className="wide">{gbp(m.mae_lgbm, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {low && low[1].bias_lgbm < -10 && (
        <p>In {monthName(low[0])}, LightGBM alone guessed {gbp(-low[1].bias_lgbm)} too low on average. Copying yesterday follows a jump in prices a day later, without having to learn it.</p>
      )}
    </section>
  );
}

/** A model run once the test was over. It is shown apart, so that nobody takes it for the model chosen in advance. */
function Extra({ extra, headline, name }: { extra: ExtraRun; headline: ResultRow | undefined; name: (m: string) => string }) {
  const rows = [...extra.rows].sort((a, b) => a.mae - b.mae);
  const winner = headline && rows[0] && rows[0].mae < headline.mae ? rows[0] : null;
  return (
    <section className="extra">
      <h3>{winner ? "A ready-made model did better than ours" : "A ready-made model, tried afterwards"}</h3>
      {winner && headline && (
        <p className="recent-note"><b>{name(winner.model)} missed by {gbp(winner.mae, 2)} on average. Our headline model missed by {gbp(headline.mae, 2)}.</b> It was run after the final test, so the headline was not switched.</p>
      )}
      <p><span className="stamp red">{extra.label}</span></p>
      <p className="fine">The same {extra.n_days} test days. Chronos-3 is used as it comes, with nothing trained or tuned by us. Its model card says it learned from data up to 15 January 2025, before the test period; we have not checked that.</p>
      <div className="scroll">
        <table>
          <thead><tr><th>Model</th><th>Average miss</th><th>Hours inside 80% range</th><th>Battery a day, simulated</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.model} title={`Run ${extra.run_id}`}>
                <th>{name(r.model)}</th><td>{gbp(r.mae, 2)}</td><td>{Math.round(r.coverage80 * 100)}%</td><td>{gbp(r.battery_gbp_per_day, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ResultsSection() {
  const recent = useStore((s) => s.recent);
  const metaChampion = useStore((s) => s.meta?.champion);
  const { data, error } = useLoad(api.results);
  const splits = useStore((s) => s.meta?.splits);
  if (error) return <p className="warn">{error}</p>;
  if (!data) return <p role="status">Reading results</p>;
  const rows = [...data.rows].sort((a, b) => a.mae - b.mae);
  // the headline model is the one chosen before the test, not whichever row did best afterwards
  const champion = data.champion ?? metaChampion ?? rows[0]?.model;
  const months = [...new Set(data.monthly.map((m) => m.month))].sort();
  const calibrated = data.monthly.filter((m) => m.model === (data.monthly.find((x) => x.model === champion)?.model ?? data.monthly[0]?.model));
  const at = (month: string) => calibrated.find((m) => m.month === month);
  const missOf = (model: string, month: string) => data.monthly.find((m) => m.model === model && m.month === month)?.mae ?? null;
  const hourModels = [champion, "naive_d1"].filter((m, i, list) => m && list.indexOf(m) === i);
  const name = (m: string) => MODEL_NAMES[m as keyof typeof MODEL_NAMES] ?? m;
  const headline = rows.find((r) => r.model === champion);
  const copy = rows.find((r) => r.model === "naive_d1");
  const better = headline ? rows.filter((r) => r.mae < headline.mae) : [];
  // which fixed split the scores come from, read off the period the API reports
  const [from, to] = data.period;
  const { part, word } = splitName(data.period, splits);
  const period = `${word} period, ${from} to ${to}`;
  return (
    <>
      <section>
        <h3>{word} period against baselines</h3>
        <p className="fine">{data.n_days} days. {period}. {part === "test" ? "Not used to choose any settings. " : "These days were used to choose settings, so read the scores as optimistic. The test period is scored separately. "}Mean absolute error in £ per MWh with 95% intervals. Battery money is simulated.</p>
        <p><b>Headline model: {name(champion)}</b>, chosen on the validation months. Every other model is shown beside it.
          {better.length > 0 && ` ${better.map((r) => name(r.model)).join(" and ")} did better here, and the headline was not changed afterwards.`}
          {headline && data.extra?.rows.some((r) => r.mae < headline.mae) ? " A ready-made model that we ran after the test did better still: see below." : ""}</p>
        {data.notes && data.notes.length > 0 && (
          <div className="caveat">
            {part === "test" && <p><b>Part of the test period was looked at before the final test, so it is not fully unseen.</b></p>}
            <details><summary>The exact notes from the saved run</summary>{data.notes.map((n) => <p key={n}>{n}</p>)}</details>
          </div>
        )}
        <DotPlot rows={rows.map((r) => ({ name: name(r.model), value: r.mae, lo: r.mae_ci[0], hi: r.mae_ci[1] }))} />
        <div className="scroll">
          <table className="results">
            <thead><tr><th>Model</th><th>Average miss</th><th>Against yesterday</th><th>Hours inside 80% range</th><th>Battery a day, simulated</th><th className="wide">Of perfect</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.model} title={`Run ${r.run_id}`} className={r.model === champion ? "headline" : ""}>
                  <th>{name(r.model)}</th><td>{gbp(r.mae, 2)}</td><td>{copy && r.model !== "naive_d1" ? `${Math.round(Math.abs(leadOver(r.mae, copy.mae)) * 100)}% ${r.mae <= copy.mae ? "better" : "worse"}` : ""}</td>
                  <td>{Math.round(r.coverage80 * 100)}%</td><td>{gbp(r.battery_gbp_per_day, 1)}</td><td className="wide">{Math.round(r.capture * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details>
          <summary>More measures</summary>
          <div className="scroll">
            <table>
              <thead><tr><th>Model</th><th>RMSE</th><th>rMAE</th><th>Pinball</th><th>In 50%</th><th>In 90%</th><th>80% width</th><th>Chance p</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.model}>
                    <th>{name(r.model)}</th><td>{r.rmse.toFixed(2)}</td><td>{r.rmae.toFixed(3)}</td><td>{r.pinball.toFixed(2)}</td><td>{Math.round(r.coverage50 * 100)}%</td>
                    <td>{Math.round(r.coverage90 * 100)}%</td><td>{r.width80.toFixed(1)}</td><td>{r.dm_p === null ? "" : r.dm_p < 0.001 ? "<0.001" : r.dm_p.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>
      {data.extra && <Extra extra={data.extra} headline={headline} name={name} />}
      {recent && <Lately recent={recent} whole={headline && copy ? leadOver(headline.mae, copy.mae) : null} period={part === "test" ? "the whole test" : "the months it was tuned on"} name={name} />}
      {months.length > 1 && (
        <section>
          <h3>Month by month, against copying yesterday</h3>
          <p className="fine">{period}. Average miss in £ per MWh: lower is better.</p>
          <LineChart
            labels={months.map((m) => monthName(m).slice(0, 3))} unit={(v) => gbp(v)} height={200}
            series={[
              { name: "copying", values: months.map((m) => missOf("naive_d1", m)), className: "s-pencil" },
              { name: name(champion), values: months.map((m) => missOf(champion, m)), className: "s-ink" },
            ]}
          />
        </section>
      )}
      {months.length > 0 && (
        <section>
          <h3>Calibration: does the 80% range hold 80%?</h3>
          <p className="fine">{period}</p>
          <LineChart
            labels={months.map((m) => monthName(m).slice(0, 3))} unit={(v) => `${Math.round(v * 100)}%`} height={190}
            series={[
              { name: "promised", values: months.map(() => 0.8), className: "s-rule" },
              { name: "before", values: months.map((m) => at(m)?.coverage80_raw ?? null), className: "s-pencil" },
              { name: "calibrated", values: months.map((m) => at(m)?.coverage80_cal ?? null), className: "s-ink" },
            ]}
          />
        </section>
      )}
      <section>
        <h3>Error by hour of the day</h3>
        <p className="fine">{period}</p>
        <LineChart
          labels={Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"))} unit={(v) => gbp(v)} height={200}
          series={hourModels.map((m, i) => ({
            name: name(m), className: i ? "s-rule" : "s-ink",
            values: Array.from({ length: 24 }, (_, h) => data.by_hour.find((b) => b.model === m && b.hour === h)?.mae ?? null),
          }))}
        />
      </section>
      {data.failures.length > 0 && (
        <section>
          <h3>What failed</h3>
          {data.failures.map((f) => (
            <article key={f.title} className="failure"><h4>{f.title}</h4><p>{f.text}</p>{f.run_id && <p className="fine">Run {f.run_id}</p>}</article>
          ))}
        </section>
      )}
    </>
  );
}

const INPUTS: Record<string, string> = {
  emb_solar_cap: "installed solar capacity", d1_max: "yesterday's highest price", d1_mean: "yesterday's average price", d1_last: "yesterday's last price",
  d1_min: "yesterday's lowest price", mean7: "the 7 day average price", mean28: "the 28 day average price", p_d1: "the price 1 day earlier",
  p_d2: "the price 2 days earlier", p_d3: "the price 3 days earlier", p_d7: "the price a week earlier", p_d14: "the price 2 weeks earlier",
};
const inputName = (name: string) => INPUTS[name] ?? name.replaceAll("_", " ");

function DriftSection() {
  const { data, error } = useLoad(api.drift);
  const test = useStore((s) => s.meta?.splits.test);
  if (error) return <p className="warn">{error}</p>;
  if (!data) return null;
  const inTest = test ? data.series.map((p, i) => (p.day >= test[0] && p.day <= test[1] ? i : -1)).filter((i) => i >= 0) : [];
  return (
    <section>
      <h3>Drift: <span className={`status ${data.status}`}>{data.status === "ok" ? "steady" : "inputs have moved away from the training data"}</span></h3>
      <LineChart labels={data.series.map((s) => s.day.slice(5))} unit={(v) => gbp(v)} height={170} shade={inTest.length ? { from: inTest[0], to: inTest[inTest.length - 1], label: "test period" } : null}
        series={[{ name: "14 day error", values: data.series.map((s) => s.mae14), className: "s-ink" }]} />
      {inTest.length > 0 && <p>The shaded days belong to the test period. We looked at part of this period before the final test, so it is not fully unseen.</p>}
      <p className="fine">Inputs that have moved furthest from the training data (PSI score; above 0.25 is a big change): {[...data.features].sort((a, b) => b.psi - a.psi).slice(0, 5).map((f) => `${inputName(f.name)} ${f.psi.toFixed(2)}`).join(", ")}.</p>
      {data.champion_log.length > 0 && (
        <>
        <p>A weekly rule also asks if another model should take over. This is a replay over the test period, for demonstration only: the headline model stays the one chosen before the test.</p>
        <ul className="champions">
          {data.champion_log.slice(-4).map((c) => (
            <li key={c.day + c.challenger}>{c.day}: {MODEL_NAMES[c.challenger] ?? c.challenger} against {MODEL_NAMES[c.champion] ?? c.champion}: <b>{c.switched ? "switched" : "kept"}</b>. {c.reason}</li>
          ))}
        </ul>
        </>
      )}
    </section>
  );
}

export function How() {
  return (
    <Page title="How it works" lead="One forecast a day, made before the auction closes, with its uncertainty, and checked against simple rules." wide>
      <River />
      <GateLine />
      <ResultsSection />
      <DriftSection />
      <section>
        <h3>Limits</h3>
        <ul>
          <li>No gas or carbon prices: no clearly licensed free source was found. Recent power prices carry the level.</li>
          <li>Only one Christmas in training, and the test period has no spring.</li>
          <li>The battery pays no fees, always gets filled and does not move the price. This is not a trading result.</li>
        </ul>
      </section>
    </Page>
  );
}
