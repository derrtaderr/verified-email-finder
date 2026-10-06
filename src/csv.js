// Minimal RFC 4180 CSV reader/writer. Node built-ins only.

function parseRecords(text) {
  const records = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); records.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); records.push(row); }
  return records.filter((r) => !(r.length === 1 && r[0] === ''));
}

export function parseCsvTable(text) {
  const records = parseRecords(String(text).replace(/^\uFEFF/, ''));
  return { header: (records[0] ?? []).map((h) => h.trim()), records: records.slice(1) };
}

export function parseCsv(text) {
  const records = parseRecords(String(text).replace(/^﻿/, ''));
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
