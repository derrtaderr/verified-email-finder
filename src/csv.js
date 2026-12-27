// Minimal RFC 4180 CSV reader/writer. Node built-ins only.

function parseRecords(text) {
  const records = [];
  let row = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let openedOn = 0;
  const lines = []; // the line each record starts on
  let startedOn = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') { quoted = true; openedOn = line; } // mid-cell (6" pipe) it is a character
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') { i++; line++; }
      row.push(field); records.push(row); lines.push(startedOn); row = []; field = ''; startedOn = line;
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); records.push(row); lines.push(startedOn); }
  const keep = records.map((r) => !(r.length === 1 && r[0] === ''));
  return { records: records.filter((_, i) => keep[i]), lines: lines.filter((_, i) => keep[i]), unclosed: quoted ? openedOn : 0 };
}

export function parseCsvTable(text) {
  const { records, lines, unclosed } = parseRecords(String(text).replace(/^\uFEFF/, ''));
  return { lines: lines.slice(1), unclosed, header: (records[0] ?? []).map((h) => h.trim()), records: records.slice(1) };
}

export function parseCsv(text) {
  const { records } = parseRecords(String(text).replace(/^﻿/, ''));
  if (!records.length) return [];
  const header = records[0].map((h) => h.trim().toLowerCase());
  return records.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

function cell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsvArrays(arrays) {
  return arrays.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

export function toCsv(rows, columns) {
  return [columns, ...rows.map((r) => columns.map((c) => r[c]))]
    .map((r) => r.map(cell).join(','))
    .join('\n') + '\n';
}
