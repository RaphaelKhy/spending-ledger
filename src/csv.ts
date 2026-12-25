import { readFileSync, writeFileSync } from 'node:fs';

/** Parse CSV (or TSV with delimiter '\t'): quoted fields, doubled quotes, CRLF. Returns rows of strings. */
export function parseDelimited(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

/** Read a CSV with a header row into objects keyed by header names. */
export function readCsvObjects(file: string, delimiter = ','): Record<string, string>[] {
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
  const [header, ...rows] = parseDelimited(text, delimiter);
  if (!header) return [];
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const quote = (v: string): string => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Write objects as CSV with the given column order. */
export function writeCsvObjects(file: string, columns: readonly string[], rows: readonly Record<string, string>[]): void {
  const lines = [columns.join(','), ...rows.map((r) => columns.map((c) => quote(r[c] ?? '')).join(','))];
  writeFileSync(file, `${lines.join('\n')}\n`);
}
