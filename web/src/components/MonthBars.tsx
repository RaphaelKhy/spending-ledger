// Spending per month as columns (app-screens §6): one hue, on the selected month (or the selected
// year's months) only; the others in a quiet grey; 4–5 faint gridlines on round ticks that top out
// above the largest month; the average as a dashed reference line (one across the plot, or one per
// year over that year's months); a month far above the average carries a short label naming its
// cause, set in a row above the plot so it never sits on a bar.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { money, monthLong, monthShort } from '../lib/format';

/** the width of a 12px label in the page's font, measured (a per-character guess runs ~20% wide) */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function labelWidth(text: string): number {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 6.6;
  measureCtx.font = `400 12px ${getComputedStyle(document.body).fontFamily}`;
  return Math.ceil(measureCtx.measureText(text).width);
}

export interface MonthDatum { key: string; value: number }
export interface MonthNote { key: string; label: string }

/** round ticks (steps of 1, 2, 2.5 or 5 × 10^n cents, at least $1) whose top sits above the largest value */
export function ticks(max: number, count = 4): number[] {
  if (max <= 0) max = 1;
  const raw = max / count, mag = 10 ** Math.floor(Math.log10(raw));
  // labels are whole dollars, so a smaller step would print the same label twice
  const step = Math.max(100, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag);
  let hi = Math.ceil(max / step) * step; if (hi <= max) hi += step;
  const out: number[] = []; for (let v = 0; v <= hi + step / 2; v += step) out.push(Math.round(v));
  return out;
}

export interface Segment { from: number; to: number; value: number }

export function MonthBars({ data, selected, highlight, average, segments, notes = [], onSelect, labelAt, height = 232 }: {
  data: MonthDatum[];
  /** the bar that takes keyboard focus, and the one in the hue unless `highlight` says otherwise */
  selected: string;
  highlight?: (key: string) => boolean;
  average?: number;
  /** dashed averages over runs of bars (indices, inclusive), e.g. one per year */
  segments?: Segment[];
  notes?: MonthNote[];
  onSelect: (key: string) => void;
  /** an x label for a bar, set from that bar's left edge (e.g. the year on each January); default: month names */
  labelAt?: (key: string, i: number) => string | null;
  height?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(760);
  const [hover, setHover] = useState<number | null>(null);
  // label widths are measured, so lay them out again once the web font has loaded
  const [, setFontsReady] = useState(false);
  useEffect(() => { document.fonts?.ready.then(() => setFontsReady(true)); }, []);
  // the tooltip is centred over its bar using its measured size; near an edge it may hang up to 16px
  // into the card's padding rather than slide over the neighbouring bar
  const tipRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (el && (el.offsetWidth !== tip.w || el.offsetHeight !== tip.h)) setTip({ w: el.offsetWidth, h: el.offsetHeight });
  });
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, el.clientWidth)));
    ro.observe(el); setW(Math.max(280, el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const yt = ticks(Math.max(...data.map((d) => d.value), average ?? 0, ...(segments ?? []).map((g) => g.value)));
  const top = yt[yt.length - 1];
  // dollars under $1k ($250, not $0.3k), thousands above ($1.5k)
  const tickLabel = (v: number) => (v < 100000 ? `$${Math.round(v / 100).toLocaleString('en-US')}` : `$${(v / 100000).toLocaleString('en-US', { maximumFractionDigits: 1 })}k`);
  const padL = 12 + Math.max(...yt.map((v) => tickLabel(v).length)) * 7.2;
  const padB = 28;
  const n = data.length, band = (w - padL) / n, bw = Math.min(44, band * 0.58);
  const cx = (i: number) => padL + band * i + band / 2;

  // note labels in rows above the plot. Each sits beside the top of its own leader line, right or
  // left of it, in the lowest row where it overlaps no label and no leader from a higher row runs
  // through it (and its own leader runs through no label below it). A small search finds a layout.
  // A label left of its leader is drawn right-aligned at the leader (textAnchor end), so it always ends at
  // its own line even if the measured width is a pixel off.
  type Place = { i: number; label: string; row: number; x0: number; x1: number; leader: number; side: 'right' | 'left' };
  const items = notes.map((nt) => ({ nt, i: data.findIndex((d) => d.key === nt.key) })).filter((it) => it.i >= 0).sort((a, b) => a.i - b.i);
  const options = items.map(({ nt, i }) => {
    const tw = labelWidth(nt.label) + 2, lx = cx(i), out: Place[] = [];
    for (let row = 0; row < 3; row++) {
      for (const [x0, x1, side] of [[lx + 5, lx + 5 + tw, 'right'], [lx - 5 - tw, lx - 5, 'left']] as const) {
        if (x0 >= padL && x1 <= w) out.push({ i, label: nt.label, row, x0, x1, leader: lx, side });
      }
    }
    return out;
  });
  // In one row, labels keep 8px apart. Across rows, neither label may sit over the other's leader: a
  // leader runs down through the rows below its label, and a label set right above another label's
  // leader reads as that line's label.
  const over = (a: Place, x: number) => x > a.x0 - 3 && x < a.x1 + 3;
  const free = (c: Place, done: Place[]) => done.every((p) => (p.row === c.row
    ? !(c.x0 < p.x1 + 8 && c.x1 > p.x0 - 8)
    : !over(c, p.leader) && !over(p, c.leader)));
  // the layout that places the most notes (ties: the first found, so lower rows and the right side win);
  // a note with no unambiguous place is left out rather than drawn where it reads as another bar's label
  let placed: Place[] = [], budget = 20000;
  const solve = (k: number, done: Place[]) => {
    if (--budget < 0 || done.length + options.length - k <= placed.length) return;
    if (k === options.length) { placed = done.slice(); return; }
    for (const c of options[k]) {
      if (!free(c, done)) continue;
      done.push(c); solve(k + 1, done); done.pop();
      if (placed.length === options.length) return;
    }
    solve(k + 1, done);
  };
  solve(0, []);
  const rows = placed.length ? Math.max(...placed.map((p) => p.row)) + 1 : 0;
  const padT = rows ? 10 + rows * 16 : 8;
  const y = (v: number) => padT + (height - padT - padB) * (1 - v / top);
  const every = band < 44 ? 2 : 1;
  const sel = data.findIndex((d) => d.key === selected);
  // period labels (labelAt) start at their bar's left edge; one that would touch the label before it is left out
  const periodLabels = new Map<number, string>();
  if (labelAt) {
    let lastEnd = -Infinity;
    data.forEach((d, i) => {
      const text = labelAt(d.key, i); if (!text) return;
      const x0 = Math.min(padL + band * i, w - text.length * 7.2);
      if (x0 < lastEnd + 10) return;
      periodLabels.set(i, text); lastEnd = x0 + text.length * 7.2;
    });
  }
  // by month, not position: selecting a month can shift the window of bars (Overview's last 12 months)
  const focus = (key: string) => (box.current?.querySelector(`[data-key="${key}"]`) as SVGGElement | null)?.focus();

  return (
    <div className="chart" ref={box}>
      <svg width="100%" height={height} viewBox={`0 0 ${w} ${height}`} role="group" aria-label={`Spending by month, ${monthLong(data[0].key)} to ${monthLong(data[n - 1].key)}`} style={{ overflow: 'visible' }}>
        {yt.map((v) => (
          <g key={v}>
            <line x1={padL} x2={w} y1={y(v)} y2={y(v)} stroke="var(--grid)" strokeWidth={1} shapeRendering="crispEdges" />
            <text x={padL - 10} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--muted)">{tickLabel(v)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const h = Math.max(0, y(0) - y(d.value)), x = cx(i) - bw / 2, r = Math.min(4, h, bw / 2.5);
          const on = highlight ? highlight(d.key) : i === sel;
          const label = labelAt ? periodLabels.get(i) ?? null : i % every === (n - 1) % every ? monthShort(d.key) : null;
          const path = h > 0 ? `M${x} ${y(0)}V${y(d.value) + r}Q${x} ${y(d.value)} ${x + r} ${y(d.value)}H${x + bw - r}Q${x + bw} ${y(d.value)} ${x + bw} ${y(d.value) + r}V${y(0)}Z` : '';
          return (
            <g key={d.key} className="bar-hit" data-bar={i} data-key={d.key} role="button" tabIndex={i === sel ? 0 : -1} aria-pressed={on} aria-label={`${monthLong(d.key)}: ${money(d.value)}`}
              onClick={() => onSelect(d.key)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(d.key); }
                if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); const k = data[i - 1].key; onSelect(k); requestAnimationFrame(() => focus(k)); }
                if (e.key === 'ArrowRight' && i < n - 1) { e.preventDefault(); const k = data[i + 1].key; onSelect(k); requestAnimationFrame(() => focus(k)); }
              }}
              onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <rect x={padL + band * i} y={padT} width={band} height={height - padT} fill="transparent" />
              <rect className="focus-ring" x={x - 4} y={y(d.value) - 4} width={bw + 8} height={h + 4} rx={6} fill="none" stroke="transparent" strokeWidth={2} />
              {path && <path className={`bar-shape${on ? '' : ' idle'}`} d={path} fill={on ? 'var(--chart-1)' : 'var(--chart-muted)'} />}
              {label && (labelAt
                ? <text x={Math.min(padL + band * i, w - label.length * 7.2)} y={height - 8} fontSize={12} fill={on ? 'var(--text)' : 'var(--muted)'} fontWeight={on ? 600 : 400}>{label}</text>
                : <text x={cx(i)} y={height - 8} textAnchor="middle" fontSize={12} fill={on ? 'var(--text)' : 'var(--muted)'} fontWeight={on ? 600 : 400}>{label}</text>)}
            </g>
          );
        })}
        <line x1={padL} x2={w} y1={y(0)} y2={y(0)} stroke="var(--muted)" strokeOpacity={0.5} strokeWidth={1} shapeRendering="crispEdges" />
        {average !== undefined && <line x1={padL} x2={w} y1={y(average)} y2={y(average)} stroke="var(--text)" strokeOpacity={0.55} strokeWidth={1} strokeDasharray="4 4" pointerEvents="none" />}
        {segments?.map((g) => (
          <line key={g.from} x1={padL + band * g.from + 1} x2={padL + band * (g.to + 1) - 1} y1={y(g.value)} y2={y(g.value)} stroke="var(--text)" strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="4 3" pointerEvents="none" />
        ))}
        {placed.map((p) => {
          const base = padT - 8 - p.row * 16, lx = cx(p.i);
          return (
            <g key={p.i} pointerEvents="none">
              <line x1={lx} x2={lx} y1={base - 9} y2={y(data[p.i].value) - 4} stroke="var(--muted)" strokeOpacity={0.6} strokeWidth={1} shapeRendering="crispEdges" strokeDasharray={bw < 6 ? '2 3' : undefined} />
              <text x={p.side === 'left' ? lx - 5 : lx + 5} y={base} textAnchor={p.side === 'left' ? 'end' : 'start'} fontSize={12} fill="var(--muted)">{p.label}</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="chart-tip" ref={tipRef} style={{
          left: Math.min(Math.max(-16, cx(hover) - tip.w / 2), w + 16 - tip.w),
          top: Math.max(0, y(data[hover].value) - tip.h - 8),
          visibility: tip.w ? 'visible' : 'hidden',
        }}>
          {monthLong(data[hover].key)}
          <b>{money(data[hover].value)}</b>
        </div>
      )}
    </div>
  );
}
