// The flat map: every number in plain HTML, for keyboards, screen readers and machines without WebGL.
import { useEffect, useRef } from "react";
import { LineChart } from "./charts.tsx";
import { dayShort, dayTiny, gbp } from "../lib/format.ts";
import { LAND_BANDS, landColour } from "../lib/palette.ts";
import { selectedForecast, useStore } from "../state/store.ts";

function HeatMap() {
  const days = useStore((s) => s.days);
  const index = useStore((s) => s.dayIndex);
  const hour = useStore((s) => s.hour);
  const selectDay = useStore((s) => s.selectDay);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d");
    if (!ctx || !days.length) return;
    const columns = Math.max(...days.map((d) => d.hours.length));
    const cw = c.width / columns;
    const rh = c.height / days.length;
    ctx.clearRect(0, 0, c.width, c.height);
    days.forEach((day, r) => {
      day.hours.forEach((_, h) => {
        const real = day.actual[h];
        const value = real ?? (day.actual.every((v) => v === null) ? day.forecast?.q50[h] : null);
        if (value === null || value === undefined) return;
        ctx.fillStyle = landColour(value);
        ctx.fillRect(h * cw, r * rh, cw + 0.5, rh + 0.5);
        if (real === null) {
          ctx.fillStyle = "rgba(244,238,223,0.6)";
          ctx.fillRect(h * cw, r * rh, cw, rh);
        }
        if (value < 0) {
          ctx.fillStyle = "#2B2A27";
          ctx.fillRect(h * cw + cw / 2 - 1.5, r * rh + rh / 2 - 1.5, 3, 3);
        }
      });
    });
    ctx.strokeStyle = "#B23A2E";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, index * rh, c.width - 2, rh);
    ctx.strokeStyle = "#2B2A27";
    ctx.strokeRect(hour * cw, index * rh, cw, rh);
  }, [days, index, hour]);
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    selectDay(Math.floor(((e.clientY - box.top) / box.height) * days.length), Math.floor(((e.clientX - box.left) / box.width) * Math.max(...days.map((d) => d.hours.length))));
  };
  return (
    <figure className="heat">
      <canvas ref={canvas} width={750} height={Math.max(360, days.length * 8)} onClick={pick} aria-label="Heat map of price by day and hour. The table below gives the chosen day in numbers." />
      <div className="heat-hours">{days[days.length - 1]?.labels_uk.map((l, i) => <span key={i}>{i % 3 === 0 ? l : ""}</span>)}</div>
      <ul className="heat-key" aria-label="Colours, £ per MWh">{LAND_BANDS.map((b) => <li key={b.label}><i style={{ background: b.colour }} />{b.label}</li>)}</ul>
      <figcaption>Days from {days.length ? dayTiny(days[0].day) : ""} at the top to {days.length ? dayTiny(days[days.length - 1].day) : ""} at the bottom, hours left to right. A dot marks a price below zero. Paler rows are forecasts.</figcaption>
    </figure>
  );
}

export function Flat() {
  const days = useStore((s) => s.days);
  const index = useStore((s) => s.dayIndex);
  const webgl = useStore((s) => s.webgl);
  const selectDay = useStore((s) => s.selectDay);
  const forecast = useStore(selectedForecast);
  const day = days[index];
  if (!day) return null;
  return (
    <main className="page paper wide-page">
      <h2>Simple 2D view</h2>
      {!webgl && <p className="warn">This browser cannot draw the 3D sheet, so the flat map is shown.</p>}
      <p className="lead">£ per MWh, UK time. Choose a day in the list or on the colour map below.</p>
      <label className="picker">
        <span>Day</span>
        <select value={index} onChange={(e) => selectDay(Number(e.target.value))}>
          {days.map((d, i) => <option key={d.day} value={i}>{dayShort(d.day)}</option>)}
        </select>
      </label>
      <h3>{dayShort(day.day)}: {day.actual.some((v) => v !== null) ? "the guess and the real price" : "the guess, real prices not out yet"}</h3>
      <LineChart
        labels={day.labels_uk.map((l) => l.slice(0, 2))} band={forecast} unit={(v) => gbp(v)} height={260}
        series={[
          ...(forecast ? [{ name: "AI's guess", values: forecast.q50 as (number | null)[], className: "s-pencil" }] : []),
          { name: "real price", values: day.actual, className: "s-ink" },
        ]}
      />
      {forecast ? <p className="fine">Grey band: where the AI expected 8 in 10 hours.</p> : <p className="warn">No forecast was made for this day.</p>}
      <h3>Every day at once</h3>
      <HeatMap />
      <h3>{dayShort(day.day)}, hour by hour</h3>
      <div className="scroll">
        <table className="hours">
          <thead><tr><th>Hour</th><th>Real price</th><th>Low end</th><th>Guess</th><th>High end</th><th className="wide">Wind, m/s</th><th className="wide">Solar, MW</th></tr></thead>
          <tbody>
            {day.hours.map((at, h) => (
              <tr key={at}>
                <th>{day.labels_uk[h]}</th>
                <td>{day.actual[h] === null ? "not published" : gbp(day.actual[h], 2)}</td>
                <td>{forecast ? gbp(forecast.q10[h], 2) : ""}</td>
                <td>{forecast ? gbp(forecast.q50[h], 2) : ""}</td>
                <td>{forecast ? gbp(forecast.q90[h], 2) : ""}</td>
                <td className="wide">{day.wind_ms[h]?.toFixed(1) ?? ""}</td>
                <td className="wide">{day.solar_mw[h]?.toFixed(0) ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
