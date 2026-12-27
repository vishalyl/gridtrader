// Small ink-on-paper charts with direct labels.
import type { Quantiles } from "../api/types.ts";
import { gbp } from "../lib/format.ts";
import { isPhone } from "../state/store.ts";

export interface Series { name: string; values: (number | null)[]; className: string }

export function LineChart({ labels, series, band, unit, height = 220, shade }: { labels: string[]; series: Series[]; band?: Quantiles | null; unit: (v: number) => string; height?: number; shade?: { from: number; to: number; label: string } | null }) {
  const all = [...series.flatMap((s) => s.values), ...(band ? [...band.q10, ...band.q90] : [])].filter((v): v is number => v !== null);
  if (!all.length) return null;
  const lo = Math.min(0, ...all);
  const top = Math.max(...all) * 1.02 || 1;
  // round ticks: 1, 2, 2.5 or 5 times a power of ten
  const raw = (top - lo) / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * base).find((v) => v >= raw)!;
  const floor = Math.floor(lo / step) * step;
  const ticks = Array.from({ length: Math.ceil((top - floor) / step) + 1 }, (_, k) => floor + k * step);
  const hi = ticks[ticks.length - 1];
  // a phone gets a narrower drawing, so that its type stays readable when scaled to the screen
  const phone = isPhone();
  const W = phone ? 360 : 620, right = phone ? 90 : 114;
  const x = (i: number) => 46 + (i / Math.max(1, labels.length - 1)) * (W - right - 46);
  const y = (v: number) => 10 + (1 - (v - floor) / (hi - floor || 1)) * (height - 34);
  const path = (values: (number | null)[]) =>
    values.map((v, i) => (v === null ? "" : `${i === 0 || values[i - 1] === null ? "M" : "L"}${x(i)},${y(v)}`)).join("");
  const ends = series.map((s) => {
    const i = s.values.reduce<number>((last, v, k) => (v === null ? last : k), -1);
    return { s, at: i < 0 ? null : y(s.values[i] as number) };
  }).filter((e) => e.at !== null).sort((a, b) => a.at! - b.at!);
  ends.forEach((e, i) => { if (i && e.at! - ends[i - 1].at! < 14) e.at = ends[i - 1].at! + 14; });
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={series.map((s) => s.name).join(", ")}>
      {shade && (
        <g className="shade">
          <rect x={x(shade.from)} y="6" width={Math.max(2, x(shade.to) - x(shade.from))} height={height - 30} />
          <text x={x(shade.from) + 6} y="18">{shade.label}</text>
        </g>
      )}
      {ticks.map((t) => (
        <g key={t}>
          <line className="grid" x1="46" x2={W - right} y1={y(t)} y2={y(t)} />
          <text x="40" y={y(t) + 4} textAnchor="end">{unit(t)}</text>
        </g>
      ))}
      {labels.map((l, i) => (i % Math.ceil(labels.length / (phone ? 5 : 8)) === 0 ? <text key={i} x={x(i)} y={height - 6} textAnchor="middle">{l}</text> : null))}
      {band && <polygon className="band" points={[...band.q90.map((v, i) => `${x(i)},${y(v)}`), ...band.q10.map((v, i) => `${x(i)},${y(v)}`).reverse()].join(" ")} />}
      {series.map((s) => <path key={s.name} className={s.className} d={path(s.values)} />)}
      {ends.map((e) => <text key={e.s.name} className={`direct ${e.s.className}`} x={W - right + 6} y={e.at! + 4}>{e.s.name}</text>)}
    </svg>
  );
}

export function DotPlot({ rows }: { rows: { name: string; value: number; lo: number; hi: number; note?: string }[] }) {
  const hi = Math.max(...rows.map((r) => r.hi)) * 1.05;
  const x = (v: number) => 180 + (v / hi) * 360;
  if (isPhone()) {
    return (
      <ul className="dot-list" aria-label="Mean absolute error by model with 95% intervals, lower is better">
        {rows.map((r) => (
          <li key={r.name}>
            <span>{r.name}</span><b>{gbp(r.value, 2)}</b>
            <i style={{ width: `${(r.value / hi) * 100}%` }} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <svg className="chart" viewBox={`0 0 620 ${rows.length * 30 + 30}`} role="img" aria-label="Mean absolute error by model with 95% intervals">
      {rows.map((r, i) => (
        <g key={r.name} transform={`translate(0 ${i * 30 + 18})`}>
          <text x="170" y="4" textAnchor="end">{r.name}</text>
          <line className="grid" x1="180" x2="540" />
          <line className="whisker" x1={x(r.lo)} x2={x(r.hi)} />
          <circle className="dot" cx={x(r.value)} r="6" />
          <text x="552" y="4">{gbp(r.value, 2)}</text>
        </g>
      ))}
      <text x="180" y={rows.length * 30 + 24}>£0</text>
      <text x="540" y={rows.length * 30 + 24} textAnchor="end">lower is better, {gbp(hi)}</text>
    </svg>
  );
}
