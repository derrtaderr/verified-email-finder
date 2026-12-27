// Local answer cache: every paid answer is kept so the same answer is never bought twice.
// On disk it is an append-only journal: a format-marker line, then one {k, v} line per answer,
// appended synchronously the moment the answer is bought, so a crash loses nothing paid for.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { normalizeDomain } from './domain.js';

export const CACHE_MARKER = { 'verified-email-finder': 'cache', version: 1 };

const norm = (v) => String(v ?? '').trim().toLowerCase();

export const personKey = (p) => [norm(p.first_name), norm(p.last_name), normalizeDomain(p.domain)].join('|');

const notOurs = (path) => new Error(`cache file ${path} is not a verified-email-finder cache (no format marker); move it aside or pass --cache <new path>`);

export function isOurCache(path) {
  try {
    const first = JSON.parse(readFileSync(path, 'utf8').split('\n', 1)[0]);
    return first?.['verified-email-finder'] === CACHE_MARKER['verified-email-finder'] && first?.version === CACHE_MARKER.version;
  } catch { return false; }
}

// Unreadable lines (a torn tail from a crash, or damage anywhere) are skipped and counted,
// never fatal to every other cached answer.
function load(path) {
  if (!isOurCache(path)) throw notOurs(path);
  const data = {};
  let corrupt = 0;
  for (const line of readFileSync(path, 'utf8').split('\n').slice(1)) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { corrupt++; continue; }
    if (rec && typeof rec.k === 'string') data[rec.k] = rec.v; else corrupt++;
  }
  return { data, corrupt };
}

const endsWithNewline = (path) => { const t = readFileSync(path, 'utf8'); return t.length === 0 || t.endsWith('\n'); };

// Recorded answers are kept under their own names, so a real run never takes one as bought.
export function openCache(path, { fresh = false, replay = false } = {}) {
  const named = (k) => (replay ? `replay:${k}` : k);
  const exists = !!path && existsSync(path);
  if (exists && !isOurCache(path)) throw notOurs(path); // even with fresh: never overwrite a foreign file
  const loaded = exists ? load(path) : { data: {}, corrupt: 0 };
  let data = fresh ? {} : loaded.data;
  let started = exists; // has a valid journal we may append to
  let tornChecked = false;
  const header = JSON.stringify(CACHE_MARKER) + '\n';
  // fresh: ignore cached answers for reads; the file itself is never truncated.
  return {
    path,
    corruptLines: loaded.corrupt,
    get: (k) => (Object.hasOwn(data, named(k)) ? data[named(k)] : undefined),
    set(key, v) {
      const k = named(key);
      data[k] = v;
      if (!path) return;
      if (!started) {
        // Create the journal only if nobody has; never truncate one (another run's answers live there).
        mkdirSync(dirname(path), { recursive: true });
        try { writeFileSync(path, header, { flag: 'wx' }); } catch (e) {
          if (e.code !== 'EEXIST') throw e;
          if (!isOurCache(path)) throw notOurs(path);
        }
        started = true;
      }
      // A torn tail from a crash must not swallow this answer: start it on its own line.
      if (!tornChecked) { tornChecked = true; if (!endsWithNewline(path)) appendFileSync(path, '\n'); }
      appendFileSync(path, JSON.stringify({ k, v }) + '\n');
    },
    size: () => Object.keys(data).length,
  };
}
