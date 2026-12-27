// The time ruler: the sun's real arc over the hours of the day, and every day on the sheet.
import { useMemo, useRef } from "react";
import { sunPosition } from "../lib/sun.ts";
import { dayShort, dayTiny, gbp } from "../lib/format.ts";
import { landColour } from "../lib/palette.ts";
import { useStore } from "../state/store.ts";

function useDrag(onAt: (fraction: number) => void) {
  const dragging = useRef(false);
  const at = (e: React.PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onAt(Math.min(0.999, Math.max(0, (e.clientX - box.left) / box.width)));
  };
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); at(e); },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => { if (dragging.current) at(e); },
    onPointerUp: () => { dragging.current = false; },
    onPointerCancel: () => { dragging.current = false; },
  };
}

function HourRuler() {
  const day = useStore((s) => s.days[s.dayIndex]);
  const hour = useStore((s) => s.hour);
  const setHour = useStore((s) => s.setHour);
  const n = day?.hours.length ?? 24;
  const drag = useDrag((f) => setHour(Math.floor(f * n)));
  const sun = useMemo(() => day?.hours.map((h) => sunPosition(Date.parse(h) + 1800000).elevation) ?? [], [day]);
  if (!day) return null;
  const x = (i: number) => ((i + 0.5) / n) * 1000;
  const y = (el: number) => 34 - Math.max(-12, el) * 0.75;
  const at = sun[hour] ?? 0;
  return (
    <div
      className="hour-ruler" role="slider" tabIndex={0} aria-label="Hour of the delivery day, UK time"
      aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={hour} aria-valuetext={day.labels_uk[hour]}
      onWheel={(e) => setHour(hour + Math.sign(e.deltaY))} {...drag}
    >
      <svg className="sun-arc" viewBox="0 0 1000 50" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" x2="1000" y1="34" y2="34" className="horizon" />
        <polyline points={sun.map((el, i) => `${x(i)},${y(el)}`).join(" ")} />
      </svg>
      <span className="sun-dot" data-up={at > -1} style={{ left: `${x(hour) / 10}%`, top: `${y(at)}px` }} />
      <span className="ruler-name hours">Drag to change the hour (UK time)</span>
      <span className="sun-caption">{at > -1 ? `Sun ${Math.round(at)}° up` : "Sun below the horizon"}</span>
      <div className="ticks">
        {day.labels_uk.map((label, i) => (
          <span key={i} className={i === hour ? "on" : ""}>
            <b>{label.slice(0, 2)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

function DayRuler() {
  const days = useStore((s) => s.days);
  const index = useStore((s) => s.dayIndex);
  const selectDay = useStore((s) => s.selectDay);
  const drag = useDrag((f) => selectDay(Math.floor(f * days.length)));
  const bars = useMemo(() => days.map((d) => {
    const known = d.actual.filter((v): v is number => v !== null);
    const values = known.length ? known : d.forecast?.q50 ?? [0];
    return { mean: values.reduce((a, b) => a + b, 0) / values.length, real: known.length > 0 };
  }), [days]);
  const max = Math.max(1, ...bars.map((b) => b.mean));
  const day = days[index];
  if (!day) return null;
  return (
    <div className="day-row">
      <span className="ruler-name">Days</span>
      <button className="step" aria-label="Earlier day" data-tip="One day earlier." disabled={index === 0} onClick={() => selectDay(index - 1)}>‹</button>
      <div
        className="day-ruler" role="slider" tabIndex={0} aria-label="Delivery day"
        aria-valuemin={0} aria-valuemax={days.length - 1} aria-valuenow={index} aria-valuetext={dayShort(day.day)}
        onWheel={(e) => selectDay(index + Math.sign(e.deltaY))} {...drag}
      >
        {bars.map((b, i) => (
          <span key={i} title={`${dayTiny(days[i].day)}: average ${gbp(b.mean)}`} className={`${i === index ? "on" : ""} ${b.real ? "" : "pencil"}`}>
            <i style={{ height: `${Math.max(6, (Math.max(b.mean, 0) / max) * 100)}%`, background: b.real ? landColour(b.mean) : undefined }} />
          </span>
        ))}
      </div>
      <button className="step" aria-label="Later day" data-tip="One day later." disabled={index === days.length - 1} onClick={() => selectDay(index + 1)}>›</button>
      <span className="day-name">{dayShort(day.day)}</span>
    </div>
  );
}

export function Ruler() {
  return (
    <section className="ruler paper" aria-label="Time">
      <HourRuler />
      <DayRuler />
    </section>
  );
}
