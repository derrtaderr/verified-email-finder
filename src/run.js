// Shared by the CLI and the MCP server: validate everything at start, then run and write files.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync, realpathSync, renameSync, mkdirSync, existsSync, statSync, unlinkSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { parseCsvTable, toCsvArrays } from './csv.js';
import { mapColumns, missingColumnsMessage, REQUIRED, allMatches, extraEmailColumns, otherPeopleEmailColumns } from './columns.js';
import { openCache } from './cache.js';
import { acquireLock, LockBusy } from './lock.js';
import { runWaterfall } from './engine.js';
import { ADAPTERS, bindAdapter } from './adapters/index.js';
import { liveTransport, replayTransport, REPLAY_KEY } from './transport.js';

export class Refusal extends Error {}

const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((s) => String(s).trim()).filter(Boolean);

function pick(name, kind, problems) {
  const def = ADAPTERS[name];
  if (!def) { problems.push(`unknown adapter "${name}" (known: ${Object.keys(ADAPTERS).join(', ')})`); return null; }
  if (def.kind !== kind) { problems.push(`"${name}" is a ${def.kind}, not a ${kind}`); return null; }
  return def;
}

export const isPrice = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

// A price is a finite number of dollars >= 0. Strings, NaN, negatives and unknown names refuse.
export function validPrices(raw, problems) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    problems.push('--prices must be a JSON object of adapter name to dollars, e.g. {"hunter": 0.024}');
    return {};
  }
  for (const [name, v] of Object.entries(raw)) {
    if (!Object.hasOwn(ADAPTERS, name)) problems.push(`--prices names unknown adapter "${name}" (known: ${Object.keys(ADAPTERS).join(', ')})`);
    else if (!isPrice(v)) problems.push(`price for "${name}" must be a finite number >= 0 (got ${JSON.stringify(v)})`);
  }
  return raw;
}

export const OUT_LOCK = '.verified-email-finder-out.lock';
export const OUTPUTS = ['enriched.csv', 'skipped-in-crm.csv', 'already-had-email.csv', 'unresolved.csv', 'ledger.json', 'ledger.attempts.jsonl'];

// Temporary files get a name that cannot be guessed and are created new, so a link planted in the
// folder is never written through.
function probe(dir) {
  const f = join(dir, `.verified-email-finder-probe-${randomUUID()}`);
  try { mkdirSync(dir, { recursive: true }); writeFileSync(f, '', { flag: 'wx' }); unlinkSync(f); return true; } catch { return false; }
}
const isOurLedger = (path) => { try { return JSON.parse(readFileSync(path, 'utf8'))?.['verified-email-finder'] === 'ledger'; } catch { return false; } };
const journalHeader = (path) => { try { return JSON.parse(readFileSync(path, 'utf8').split('\n', 1)[0]); } catch { return null; } };
const isOurJournal = (path) => journalHeader(path)?.['verified-email-finder'] === 'attempts';
// A verified-email-finder out dir is one holding our ledger, or our attempts journal (a killed run leaves only that).
const isOurOutDir = (dir) => isOurLedger(join(dir, 'ledger.json')) || isOurJournal(join(dir, 'ledger.attempts.jsonl'));

// Everything that will be written is checked before the first paid call.
function checkOutDir(outDir, flag) {
  if (existsSync(outDir) && !statSync(outDir).isDirectory()) throw new Refusal(`${flag.out} ${outDir} is a file, not a directory`);
  if (!probe(outDir)) throw new Refusal(`${flag.out} ${outDir} is not writable`);
}
function checkWritable({ outDir, cachePath, dryRun, overwrite, flag }) {
  if (!overwrite && !isOurOutDir(outDir)) {
    const foreign = OUTPUTS.filter((f) => existsSync(join(outDir, f)));
    if (foreign.length) throw new Refusal(`${flag.out} ${outDir} holds ${foreign.join(', ')} not written by verified-email-finder; pass ${flag.overwrite} to replace`);
  }
  if (!dryRun) {
    if (existsSync(cachePath) && statSync(cachePath).isDirectory()) throw new Refusal(`${flag.cache} ${cachePath} is a directory`);
    if (!probe(dirname(cachePath))) throw new Refusal(`${flag.cache} ${cachePath} is not writable`);
  }
}

export function prepare(opts, env = process.env) {
  const problems = [];
  if (!opts.csv) throw new Refusal('a leads CSV path is required');
  const csvPath = resolve(opts.csv);
  let csvText;
  try { csvText = readFileSync(csvPath, 'utf8'); } catch (e) { throw new Refusal(`cannot read ${opts.csv}${e.code === 'EISDIR' ? ' (it is a directory)' : ''}`); }
  const finderNames = list(opts.providers);
  if (!finderNames.length) problems.push('--providers is required (comma-separated finder adapters)');
  if (!opts.verify) problems.push('--verify is required: a provider address is a claim until a verifier calls it valid');
  let maxCost;
  if (opts.maxCost !== undefined && opts.maxCost !== null) {
    maxCost = Number(opts.maxCost);
    if (opts.maxCost === '' || opts.maxCost === true || !Number.isFinite(maxCost) || maxCost < 0) problems.push('--max-cost must be a number of dollars >= 0');
  }
  const mcp = opts.surface === 'mcp';
  if (opts.noCeiling && maxCost !== undefined) problems.push(mcp ? 'noCeiling and maxCost contradict; pass one' : '--no-ceiling and --max-cost contradict; pass one');
  if (!opts.dryRun && !opts.noCeiling && maxCost === undefined) {
    problems.push(mcp ? 'maxCost is required for a real run (or pass noCeiling: true)' : '--max-cost is required for a real run (or pass --no-ceiling)');
  }
  const finders = finderNames.map((n) => pick(n, 'finder', problems)).filter(Boolean);
  const verifier = opts.verify ? pick(opts.verify, 'verifier', problems) : null;
  if (opts.crm === '') problems.push('crm needs a value; leave it out to run without the CRM check');
  const crm = opts.crm ? pick(opts.crm, 'crm', problems) : null;

  let prices = {};
  if (opts.pricesObject !== undefined) prices = validPrices(opts.pricesObject, problems);
  else if (opts.prices) {
    let raw;
    let readable = true;
    try { raw = JSON.parse(readFileSync(resolve(opts.prices), 'utf8')); } catch { readable = false; problems.push(`--prices ${opts.prices} is not a readable JSON file`); }
    if (readable) prices = validPrices(raw, problems);
  }

  const replay = opts.replay ? resolve(opts.replay) : null;
  if (replay && !existsSync(replay)) problems.push(`--replay directory ${opts.replay} does not exist`);
  const chosen = [...finders, verifier, crm].filter(Boolean);
  if (!replay) {
    const missing = chosen.filter((d) => !env[d.envKey]).map((d) => `${d.envKey} (for ${d.name})`);
    for (const d of chosen) if (/\s/.test(env[d.envKey] ?? '')) problems.push(`${d.envKey} holds a space or a line break; paste it again`);
    if (missing.length) problems.push(`missing key(s), nothing was spent: ${missing.join(', ')}`);
  }

  // The user's header and cells are kept verbatim; the engine sees only the columns it needs.
  const table = parseCsvTable(csvText);
  const header = table.header;
  if (table.unclosed) problems.push(`${opts.csv}: the quote opened on line ${table.unclosed} is never closed, so the rows after it cannot be read`);
  else if (table.swallowed) problems.push(`${opts.csv}: the quote opened on line ${table.swallowed.from} runs into line ${table.swallowed.to}, so the rows between would be lost; remove it or double it`);
  const wide = table.unclosed || table.swallowed ? -1 : table.records.findIndex((r) => r.slice(header.length).some((c) => c.trim()));
  if (wide >= 0) problems.push(`${opts.csv}: line ${table.lines[wide]} has ${table.records[wide].length} cells but the header has ${header.length} (is there a comma in a cell that needs quotes?)`);
  const at = mapColumns(header);
  // An address in any column that holds addresses counts as the person's existing email, so a
  // filled Work Email beside a blank Email is never bought again (--refind overrides).
  const extra = extraEmailColumns(header, table.records, at.email);
  const rows = table.records.map((rec, i) => {
    const r = { __i: i };
    for (const [k, j] of Object.entries(at)) if (j >= 0) r[k] = rec[j] ?? '';
    if (!String(r.email ?? '').includes('@')) {
      const found = extra.map((j) => rec[j] ?? '').find((c) => String(c).includes('@'));
      if (found !== undefined) r.email = found;
    }
    return r;
  });
  const emailInfo = { used: at.email >= 0 ? header[at.email] : null, also: extra.map((j) => header[j]) };
  const notices = [];
  for (const f of Object.keys(at)) {
    // A second email column holding addresses is read too (named below), so it is not called ignored.
    const m = allMatches(header, f).filter((j) => f !== 'email' || !extra.includes(j));
    if (m.length > 1) notices.push(`${f} matches more than one column: using "${header[m[0]]}" (column ${m[0] + 1}); ignoring ${m.slice(1).map((j) => `"${header[j]}" (column ${j + 1})`).join(', ')}`);
  }
  if (emailInfo.also.length) notices.push(`more than one column holds email addresses: using ${emailInfo.used ?? 'none'}, also reading ${emailInfo.also.join(', ')}; an address in any of them counts as existing (pass --refind to look again)`);
  const others = otherPeopleEmailColumns(header, table.records, at.email).map((j) => header[j]);
  if (others.length) notices.push(`not reading ${others.join(', ')} as the lead's email: the name says it is not the lead's own address`);
  for (const c of OURS) {
    const as = writtenAs(header, table.records, c);
    if (as !== c) notices.push(`your ${header[ownColumn(header, c)]} column is kept; ours is written as ${as}`);
  }
  const absent = REQUIRED.filter((c) => at[c] < 0);
  if (absent.length) problems.push(missingColumnsMessage(opts.csv, header, absent));
  else if (!rows.length) problems.push(`${opts.csv} has no data rows`);

  if (problems.length) throw new Refusal(problems.join('\n'));
  for (const n of notices) opts.warn?.(n);

  const cachePath = resolve(opts.cache ?? '.verified-email-finder/cache.json');
  const outDir = resolve(opts.out ?? '.');
  const flag = mcp ? { out: 'outDir', cache: 'cache', overwrite: 'overwrite: true' } : { out: '--out', cache: '--cache', overwrite: '--overwrite' };
  // Every run (dry or real) takes the out-dir lock BEFORE reading what is in the out dir, so a run
  // racing a live one hears "in use", never that the live run's half-written files are foreign.
  // A real run also takes the cache lock. Released by execute, on a throw, or on exit.
  checkOutDir(outDir, flag);
  const locks = [];
  const release = () => { while (locks.length) locks.pop()(); };
  const take = (target, o) => {
    try { locks.push(acquireLock(target, { warn: opts.warn, ...o })); } catch (e) { release(); if (e instanceof LockBusy) throw new Refusal(e.message); throw e; }
  };
  take(outDir, { path: join(outDir, OUT_LOCK), label: 'out dir', subject: `${flag.out} ${outDir}`, hint: `use a different ${flag.out}` });
  let cache;
  try {
    checkWritable({ outDir, cachePath, dryRun: !!opts.dryRun, overwrite: !!opts.overwrite, flag });
    try { cache = openCache(cachePath, { fresh: !!opts.fresh, replay: !!replay }); } catch (e) { throw new Refusal(e.message); }
    if (cache.corruptLines) opts.warn?.(`cache ${cachePath} had ${cache.corruptLines} unreadable line(s); skipped them`);
    if (!opts.dryRun) take(cachePath, {});
  } catch (e) {
    release();
    throw e;
  }

  // Anything that throws once the lock is held releases it (a long-lived MCP server would
  // otherwise be locked out of that cache until restart).
  try {
    let transport;
    try { transport = replay ? replayTransport(replay) : liveTransport({ notify: opts.notify, signal: opts.signal }); } catch (e) { throw new Refusal(`--replay ${opts.replay}: ${e.message}`); }
    const bind = (d) => bindAdapter(d, { key: replay ? REPLAY_KEY : env[d.envKey], transport, price: prices[d.name] });
    return {
      rows, header, records: table.records, emailColumn: at.email, emailInfo, maxCost, noCeiling: !!opts.noCeiling, refind: !!opts.refind, dryRun: !!opts.dryRun, mode: replay ? 'replay' : 'live',
      finders: finders.map(bind), verifier: bind(verifier), crm: crm ? bind(crm) : null,
      outDir, csvPath,
      cachePath, cache, release,
    };
  } catch (e) {
    release();
    throw e;
  }
}

// What to do about a halt: a refused key is fixed, an outage is waited out.
export const adviceFor = (name, reason) => (/out of credits/.test(reason) ? `add credits to your ${name} account`
  : /auth failures/.test(reason) ? `check ${ADAPTERS[name]?.envKey ?? 'its key'}`
  : 're-run later; every answer already bought is in the cache');
export const haltAdvice = (halted) => adviceFor(halted.split(':')[0], halted);

const money = (n) => `$${n.toFixed(4)}`;

export function summarize(p, result, paths) {
  const t = result.ledger.totals;
  const lines = [];
  const ceiling = p.maxCost == null ? 'no ceiling' : `ceiling ${money(p.maxCost)} per run`;
  lines.push(`verified-email-finder ${p.mode}${p.dryRun ? ' (dry run, nothing bought)' : ''}: ${t.rows} rows, ${ceiling}`);
  lines.push(`  ladder          ${result.ledger.run.finders.join(' > ')}, verified by ${result.ledger.run.verifier}`);
  const ei = p.emailInfo;
  if (ei && (ei.used || ei.also.length)) {
    lines.push(`  email column    ${ei.used ?? 'none'}${ei.also.length ? `; also holding addresses: ${ei.also.join(', ')} (an address in any of them counts as existing)` : ''}`);
  }
  lines.push(`  enriched        ${t.enriched}${paths.enriched ? `  -> ${paths.enriched}` : ''}`);
  if (paths.previous) lines.push(`  stopped early; the previous enriched.csv is kept as ${paths.previous}`);
  lines.push(`  skipped in CRM  ${t.suppressed}${paths.skipped ? `  -> ${paths.skipped}` : ''}${result.ledger.run.crm ? '' : '  (suppression off)'}`);
  if (p.dryRun) {
    const dups = result.unresolved.filter((r) => r.reason === 'dry-run-duplicate').length;
    const other = t.unresolved - dups - (result.ledger.projection?.rowsNeedingSpend ?? 0);
    lines.push(`  would need spend ${result.ledger.projection?.rowsNeedingSpend ?? 0}${dups ? ` (+${dups} duplicate, free from cache)` : ''}${other ? `, ${other} unresolvable` : ''}`);
  } else lines.push(`  unresolved      ${t.unresolved}${paths.unresolved ? `  -> ${paths.unresolved}` : ''}`);
  const down = result.unresolved.filter((r) => r.reason === 'finders-unavailable').length;
  if (down) lines.push(`  finders unavailable ${down} (every finder errored; nothing was bought for these rows; re-run later to retry them)`);
  const unjudged = result.unresolved.filter((r) => r.reason === 'verifier-unavailable').length;
  if (unjudged) lines.push(`  verifier unavailable ${unjudged} (the verifier errored, so these addresses were never judged; re-run later to verify them from the cache)`);
  if (t.alreadyHadEmail) lines.push(`  already had an email ${t.alreadyHadEmail} (kept, not re-bought; pass --refind to look again)${paths.existing ? `  -> ${paths.existing}` : ''}`);
  lines.push(`  spent ${money(t.spent)}, wasted ${money(t.wasted)} on answers the verifier rejected`);
  if ((t.runsInOutDir ?? 0) > 1) lines.push(`  spent across ${t.runsInOutDir} runs in this out dir ${money(t.spentAllRuns)}; the ceiling is per run`);
  lines.push(`  cache hits ${t.cacheHits}, outages ${t.errors}, capped ${result.ledger.run.capped ? 'yes' : 'no'}`);
  for (const [name, s] of Object.entries(result.ledger.byAdapter)) {
    lines.push(`    ${name.padEnd(16)}${String(s.calls).padStart(3)} calls  ${money(s.spent)} spent  ${money(s.wasted)} wasted  ${s.errors} outages`);
  }
  for (const d of result.ledger.run.dropped ?? []) lines.push(`  DROPPED ${d.adapter}: ${d.reason}; ${adviceFor(d.adapter, d.reason)}`);
  if (result.ledger.run.halted) lines.push(`  HALTED ${result.ledger.run.halted}; no further calls were made; ${haltAdvice(result.ledger.run.halted)}`);
  if (p.dryRun) lines.push('  note: a dry run does not test finder or verifier keys');
  const pr = result.ledger.projection;
  if (pr) lines.push(`  projected spend ${money(pr.best)} to ${money(pr.worst)} for ${pr.rowsNeedingSpend} rows; ceiling binds: ${pr.ceilingBinds}`);
  lines.push(`  ledger -> ${paths.ledger}`);
  return lines.join('\n') + '\n';
}

// A column of the user's that shares a name with ours and holds anything is kept; ours goes beside it.
const OURS = ['email_source', 'email_verifier', 'email_status', 'crm_id', 'reason'];
const ownColumn = (header, name) => header.findIndex((h) => h.toLowerCase() === name);
function writtenAs(header, records, name) {
  let as = name;
  for (let j = ownColumn(header, as); j >= 0 && records.some((r) => String(r[j] ?? '').trim()); j = ownColumn(header, as)) as = `new_${as}`;
  return as;
}

// The mapped email column is filled in place, an empty column of ours is reused, and the rest pass through.
function table(p, results, added) {
  const header = [...p.header];
  const slot = {};
  for (const c of added) {
    const as = c === 'email' ? c : writtenAs(p.header, p.records, c);
    const j = c === 'email' && p.emailColumn >= 0 ? p.emailColumn : ownColumn(header, as);
    slot[c] = j >= 0 ? j : header.push(as) - 1;
  }
  const out = results.map((r) => {
    const cells = header.map((_, j) => p.records[r.__i]?.[j] ?? '');
    for (const c of added) cells[slot[c]] = r[c] ?? '';
    return cells;
  });
  return toCsvArrays([header, ...out]);
}

const atomic = (path, text) => { const t = `${path}.${randomUUID()}.tmp`; writeFileSync(t, text, { flag: 'wx' }); try { renameSync(t, path); } catch (e) { rmSync(t, { force: true }); throw e; } };
export const ATTEMPTS_MARKER = { 'verified-email-finder': 'attempts', version: 1 };

// Spend recorded nowhere else: sum every kept attempts journal of ours in this out dir.
function spendAcrossRuns(dir) {
  let spent = 0;
  let runs = 0;
  for (const f of readdirSync(dir).filter((x) => /^ledger\.attempts(\..+)?\.jsonl$/.test(x))) {
    const path = join(dir, f);
    if (!isOurJournal(path)) continue;
    runs++;
    for (const line of readFileSync(path, 'utf8').split('\n').slice(1)) {
      try { const a = JSON.parse(line); if (!a.cached && Number.isFinite(a.cost)) spent += a.cost; } catch { /* torn */ }
    }
  }
  return { spent: Math.round(spent * 1e6) / 1e6, runs };
}

function rotatedName(dir, journalPath) {
  const h = journalHeader(journalPath);
  const when = h?.['verified-email-finder'] === 'attempts' && typeof h.startedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(h.startedAt) ? h.startedAt : statSync(journalPath).mtime.toISOString();
  const stamp = when.replace(/[:.]/g, '-');
  let name = join(dir, `ledger.attempts.${stamp}.jsonl`);
  for (let i = 2; existsSync(name); i++) name = join(dir, `ledger.attempts.${stamp}-${i}.jsonl`);
  return name;
}

// Durable by construction: each attempt is appended to ledger.attempts.jsonl and each paid answer
// to the cache journal as it happens. ledger.json and the CSVs are written atomically at the end,
// and ledger.json is also written if the run crashes or is interrupted.
export async function execute(p, opts = {}) {
  // The lock is released however execute ends: done, crashed, or a throw before the engine starts.
  try { return await executeHeld(p, opts); } finally { p.release?.(); }
}

async function executeHeld(p, { display = (x) => x, shouldStop } = {}) {
  const { cache } = p;
  mkdirSync(p.outDir, { recursive: true });
  const paths = { ledger: join(p.outDir, 'ledger.json') };
  const journalPath = join(p.outDir, 'ledger.attempts.jsonl');
  const startedAt = new Date().toISOString();
  // Never truncate an attempts journal: a previous (possibly killed) run's record is rotated aside.
  if (existsSync(journalPath)) renameSync(journalPath, rotatedName(p.outDir, journalPath));
  writeFileSync(journalPath, JSON.stringify({ ...ATTEMPTS_MARKER, startedAt }) + '\n', { flag: 'wx' });
  let live = null;
  const saveLedger = (ledger) => { ledger.run.startedAt = startedAt; atomic(paths.ledger, JSON.stringify(ledger, null, 2) + '\n'); };
  let result;
  try {
    result = await runWaterfall({
      rows: p.rows, finders: p.finders, verifier: p.verifier, crm: p.crm, cache, maxCost: p.maxCost, dryRun: p.dryRun, mode: p.mode, refind: p.refind,
      onStart: (l) => { live = l; }, onAttempt: (line) => appendFileSync(journalPath, JSON.stringify(line) + '\n'), shouldStop,
    });
  } catch (e) {
    if (live) { live.run.crashed = String(e?.message ?? e); saveLedger(live); }
    throw e;
  }
  if (!p.dryRun) {
    paths.enriched = join(p.outDir, 'enriched.csv');
    paths.skipped = join(p.outDir, 'skipped-in-crm.csv');
    if (result.existing.length) paths.existing = join(p.outDir, 'already-had-email.csv');
    paths.unresolved = join(p.outDir, 'unresolved.csv');
    // A run that stopped early knows less than the last one, so that one's results are kept.
    if ((result.ledger.run.halted || result.ledger.run.interrupted) && existsSync(paths.enriched)) {
      paths.previous = join(p.outDir, `enriched.${statSync(paths.enriched).mtime.toISOString().replace(/[:.]/g, '-')}.csv`);
      renameSync(paths.enriched, paths.previous);
    }
    atomic(paths.enriched, table(p, result.enriched, ['email', 'email_source', 'email_verifier', 'email_status']));
    atomic(paths.skipped, table(p, result.skipped, ['crm_id']));
    if (paths.existing) atomic(paths.existing, table(p, result.existing, []));
    else {
      // Never leave a previous run's list behind, unless it is the list this run was given.
      const old = join(p.outDir, 'already-had-email.csv');
      const real = (f) => (existsSync(f) ? realpathSync(f) : f);
      if (real(old) !== real(p.csvPath)) rmSync(old, { force: true });
    }
    atomic(paths.unresolved, table(p, result.unresolved, ['reason']));
  }
  const all = spendAcrossRuns(p.outDir);
  result.ledger.totals.spentAllRuns = all.spent;
  result.ledger.totals.runsInOutDir = all.runs;
  saveLedger(result.ledger);
  const shown = Object.fromEntries(Object.entries(paths).map(([k, v]) => [k, display(v)]));
  return { result, paths, summary: summarize(p, result, shown) };
}
