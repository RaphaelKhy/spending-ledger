// Monthly series for the bar charts (History's "Every month", the chart over Transactions): the
// per-year averages drawn as dashed segments, and the event labels naming the tag behind a big month.
import type { MonthNote, Segment } from '../components/MonthBars';
import type { Tag } from '../data/types';
import { sumBy } from './ledger';
import type { Tx } from './store';

export interface YearSpan { year: string; months: string[]; total: number; perMonth: number }

/** the average of `perMonth` over the final months among `ms` (a month still waiting for statements would pull
 *  it down); over all of them when none is final yet */
export function finalAverage(ms: readonly string[], perMonth: ReadonlyMap<string, number>, isFinal: (m: string) => boolean): number {
  const use = ms.some(isFinal) ? ms.filter(isFinal) : ms;
  return use.length ? Math.round(use.reduce((s, m) => s + (perMonth.get(m) ?? 0), 0) / use.length) : 0;
}

/** each calendar year among `months`: its months, its total so far and its monthly average over its final months */
export function yearSpans(months: readonly string[], perMonth: ReadonlyMap<string, number>, isFinal: (m: string) => boolean = () => true): YearSpan[] {
  return [...new Set(months.map((m) => m.slice(0, 4)))].map((year) => {
    const ms = months.filter((m) => m.startsWith(year));
    const total = ms.reduce((s, m) => s + (perMonth.get(m) ?? 0), 0);
    return { year, months: ms, total, perMonth: finalAverage(ms, perMonth, isFinal) };
  });
}

/** one dashed average per year, as chart segments over `months` */
export const yearSegments = (spans: readonly Pick<YearSpan, 'months' | 'perMonth'>[], months: readonly string[]): Segment[] =>
  spans.map((s) => ({ from: months.indexOf(s.months[0]), to: months.indexOf(s.months[s.months.length - 1]), value: s.perMonth }));

/** the month each tag mattered most, where it lifted the month well above its year's average */
export function tagNotes(spans: readonly Pick<YearSpan, 'months' | 'perMonth'>[], perMonth: ReadonlyMap<string, number>, txs: readonly Tx[], tagById: ReadonlyMap<string, Tag>): MonthNote[] {
  const best = new Map<string, { key: string; v: number }>();
  for (const s of spans) for (const m of s.months) {
    const value = perMonth.get(m) ?? 0, excess = value - s.perMonth;
    if (value <= 0 || value < s.perMonth * 1.25) continue;
    const top = [...sumBy(txs.filter((t) => t.date.startsWith(m) && t.tagIds.length), (t) => t.tagIds)].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= excess * 0.4 && (best.get(top[0])?.v ?? 0) < top[1]) best.set(top[0], { key: m, v: top[1] });
  }
  return [...best].filter(([tag]) => tagById.has(tag)).map(([tag, { key }]) => ({ key, label: tagById.get(tag)!.name }));
}
