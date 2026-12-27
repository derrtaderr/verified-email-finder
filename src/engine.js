import { personKey, openCache } from './cache.js';
import { normalizeDomain } from './domain.js';

// The engine. It never names a provider: it sees adapters by kind (finder, verifier, crm).

const round = (n) => Math.round(n * 1e6) / 1e6;

function newLedger({ finders, verifier, crm, maxCost, dryRun, mode }) {
  return {
    'verified-email-finder': 'ledger',
    version: 1,
    run: {
      mode, dryRun: !!dryRun, maxCost: maxCost ?? null,
      finders: finders.map((f) => f.name), verifier: verifier.name,
      crm: crm ? crm.name : null, suppression: crm ? 'on' : 'off', capped: false, dropped: [], halted: null,
    },
    totals: { rows: 0, suppressed: 0, enriched: 0, unresolved: 0, alreadyHadEmail: 0, spent: 0, wasted: 0, cacheHits: 0, errors: 0 },
    byAdapter: {},
    attempts: [],
    projection: null,
  };
}

// The address must be on the company domain or a subdomain of it (eu.acme.com for acme.com).
// A parent domain, a sibling TLD or a look-alike (notacme.com) is a mismatch.
export function onCompanyDomain(email, companyDomain) {
  const at = String(email).lastIndexOf('@');
  if (at < 0 || !companyDomain) return false;
  const d = normalizeDomain(String(email).slice(at + 1));
  return d === companyDomain || d.endsWith(`.${companyDomain}`);
}
// Exactly one address: one @, no whitespace, commas, semicolons or brackets, a non-empty local
// part, and a domain of valid labels with an alphabetic TLD. Checked before the domain rule.
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}$/i;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export function isSingleAddress(email) {
  const s = String(email);
  if (s.length > 254 || /[\s,;<>()\[\]"\\]/.test(s)) return false;
  const parts = s.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!LOCAL.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((l) => LABEL.test(l)) && /^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i.test(labels[labels.length - 1]);
}
const answerOutcome = (email, companyDomain) => (!email ? 'miss'
  : !isSingleAddress(email) ? 'malformed-address'
  : onCompanyDomain(email, companyDomain) ? 'hit' : 'domain-mismatch');

// A cell counts as an address only if it holds an @; N/A, -, null, TBD and blanks are placeholders.
export const hasEmail = (cell) => String(cell ?? '').includes('@');

// A lookup is paid for, so the name must be a name and the domain a domain.
const PLACEHOLDER = /^(#?n\/a|n\.a\.?|tbd|unknown|undefined)$/i;
const EXPORTED_BLANK = /^(null|NULL|none|NONE)$/; // Null and None, capitalized, are real surnames
const isName = (v) => /\p{L}/u.test(String(v ?? '')) && !PLACEHOLDER.test(String(v).trim()) && !EXPORTED_BLANK.test(String(v).trim());
const isDomain = (v) => !PLACEHOLDER.test(String(v ?? '').trim()) && /^[^\s.,;@]+(\.[^\s.,;@]+)*\.\p{L}[\p{L}\p{N}-]*$/u.test(normalizeDomain(v));
export const hasInputs = (p) => isName(p.first_name) && isName(p.last_name) && isDomain(p.domain);

export async function runWaterfall({ rows, finders, verifier, crm = null, cache = null, maxCost, dryRun = false, mode = 'live', refind = false, onStart, onAttempt, shouldStop = () => false }) {
  // Cheapest first; stable on the user's order for equal prices.
  const ladder = finders.map((f, i) => [f, i]).sort((a, b) => a[0].price - b[0].price || a[1] - b[1]).map(([f]) => f);
  // No cache file still means no double-buying inside one run.
  cache ??= openCache(null);
  const ledger = newLedger({ finders: ladder, verifier, crm, maxCost, dryRun, mode });
  const enriched = [];
  const skipped = [];
  const unresolved = [];
  const existing = []; // rows that came in with an email
  onStart?.(ledger);

  const stat = (name) => (ledger.byAdapter[name] ??= { calls: 0, spent: 0, hits: 0, wasted: 0, errors: 0 });
  const record = (line) => {
    const full = { email: null, cost: 0, cached: false, error: null, ...line };
    full.cost = round(full.cost);
    ledger.attempts.push(full);
    onAttempt?.(full);
    if (full.adapter !== '-') {
      const s = stat(full.adapter);
      if (!full.cached && !['refused-ceiling', 'dropped', 'halted'].includes(full.outcome)) s.calls++;
      s.spent = round(s.spent + full.cost);
      if (full.outcome === 'error') { s.errors++; ledger.totals.errors++; }
    }
    ledger.totals.spent = round(ledger.totals.spent + full.cost);
    return full;
  };
  // Refuse-before-crossing: a paid call is refused if spent + its price would exceed the ceiling,
  // and once one is refused the run makes no further paid calls.
  // Fail closed: a price or running total that is not a finite number refuses the call.
  const finite = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  let refusal = null;
  const mayCall = (price) => {
    refusal = null;
    if (ledger.run.capped) return false;
    if (!finite(price) || !finite(ledger.totals.spent)) {
      refusal = `non-finite price ${JSON.stringify(price)} or total ${JSON.stringify(ledger.totals.spent)}; refused (fail closed)`;
      ledger.run.capped = true;
      return false;
    }
    if (maxCost == null) return true;
    if (round(ledger.totals.spent + price) > maxCost) { ledger.run.capped = true; return false; }
    return true;
  };
  // Dry run: best case = the next paid step answers; worst = every remaining finder answers
  // and each answer needs a verifier call.
  const proj = { rowsNeedingSpend: 0, best: 0, worst: 0 };
  const projected = new Set();
  const project = (order, fromIdx, best, worstHead = 0) => {
    let worst = worstHead;
    for (let j = fromIdx; j < order.length; j++) worst += order[j].price + verifier.price;
    proj.rowsNeedingSpend++;
    proj.best = round(proj.best + best);
    proj.worst = round(proj.worst + worst);
  };
  // Repeated auth failures mean a bad key, not a bad row: stop calling that adapter.
  const AUTH_LIMIT = 3;
  const strikes = {};
  const dropped = new Set();
  const isAuth = (e) => [401, 402, 403].includes(e?.status); // 402: no credits left
  const struck = (name, e) => {
    strikes[name] = isAuth(e) ? (strikes[name] ?? 0) + 1 : 0;
    return strikes[name] >= AUTH_LIMIT ? e.status === 402 ? 'out of credits' : `${AUTH_LIMIT} consecutive auth failures (HTTP ${e.status})` : null;
  };
  // Every address needs a verdict, so a verifier failing for any reason stops the buying.
  const VERIFIER_LIMIT = 3;
  let verifierErrors = 0;
  const halt = (n, adapter, kind, reason) => {
    ledger.run.halted = `${adapter}: ${reason}`;
    record({ row: n, adapter, kind, outcome: 'halted', reason });
  };
  const waste = (line) => {
    stat(line.adapter).wasted = round(stat(line.adapter).wasted + line.cost);
    ledger.totals.wasted = round(ledger.totals.wasted + line.cost);
  };

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const n = i + 1;
    ledger.totals.rows++;
    // A row that already has an email is not re-bought unless asked (--refind). Checked first: a stopped
    // run does not turn a person with an address into a failure.
    if (!refind && hasEmail(row.email)) {
      record({ row: n, adapter: '-', kind: 'row', outcome: 'skipped', reason: 'already-has-email' });
      ledger.totals.alreadyHadEmail++;
      existing.push(row);
      continue;
    }
    if (!hasInputs(row)) { unresolved.push({ ...row, reason: 'missing-input' }); continue; }
    if (!ledger.run.interrupted && shouldStop()) ledger.run.interrupted = true;
    if (ledger.run.interrupted) {
      record({ row: n, adapter: '-', kind: 'row', outcome: 'not-attempted', reason: 'interrupted' });
      unresolved.push({ ...row, reason: 'interrupted' });
      continue;
    }
    if (ledger.run.halted) {
      record({ row: n, adapter: '-', kind: 'row', outcome: 'not-attempted', reason: 'halted' });
      unresolved.push({ ...row, reason: 'halted' });
      continue;
    }
    // Adapters, the CRM and the cache key see trimmed names and the normalized domain, so a padded
    // cell cannot cache a miss for a clean one; the output keeps the user's cells.
    // A placeholder email is not sent to the CRM as an address.
    const person = {
      ...row, first_name: String(row.first_name).trim(), last_name: String(row.last_name).trim(),
      domain: normalizeDomain(row.domain), email: hasEmail(row.email) ? row.email : '',
    };

    // Suppression BEFORE spend. A failed check is not proof the person is new, so no spend.
    if (crm) {
      let hit;
      try {
        hit = await crm.lookup(person);
      } catch (e) {
        record({ row: n, adapter: crm.name, kind: 'crm', outcome: 'error', error: String(e.message ?? e) });
        if (shouldStop()) { ledger.run.interrupted = true; unresolved.push({ ...row, reason: 'interrupted' }); continue; }
        const why = struck(crm.name, e);
        if (why) halt(n, crm.name, 'crm', why);
        unresolved.push({ ...row, reason: 'crm-unavailable' });
        continue;
      }
      struck(crm.name, null);
      record({ row: n, adapter: crm.name, kind: 'crm', outcome: hit?.present ? 'present' : 'absent' });
      if (hit?.present) { skipped.push({ ...row, crm_id: hit.id ?? '' }); continue; }
    }

    if (dryRun && projected.has(personKey(row))) {
      record({ row: n, adapter: '-', kind: 'row', outcome: 'not-attempted', reason: 'dry-run-duplicate' });
      unresolved.push({ ...row, reason: 'dry-run-duplicate' });
      continue;
    }

    let accepted = null;
    let ceiling = false;
    let dry = false;
    let answered = false; // some finder gave an answer (any outcome but an error) for this row
    let unjudged = false; // the verifier errored on an address, so it was never judged
    // Use what is already paid for before buying anything: an address the verifier called valid, or else
    // one it never got to judge. The other finders follow in price order.
    const verdictOn = (f) => {
      const found = cache?.get(`finder:${f.name}:${personKey(row)}`)?.email;
      if (answerOutcome(found, person.domain) !== 'hit') return null;
      return cache.get(`verify:${verifier.name}:${found}`)?.status ?? 'unjudged';
    };
    const first = ladder.find((f) => verdictOn(f) === 'valid') ?? ladder.find((f) => verdictOn(f) === 'unjudged');
    const order = first ? [first, ...ladder.filter((f) => f !== first)] : ladder;
    for (let k = 0; k < order.length; k++) {
      const f = order[k];
      if (ledger.run.halted) continue;
      const fKey = `finder:${f.name}:${personKey(row)}`;
      const memo = cache?.get(fKey);
      // A dropped finder is not called again, but what it already answered is paid for and still used.
      if (dropped.has(f.name) && memo === undefined) continue;
      let email;
      let fLine;
      if (memo !== undefined) {
        email = memo.email;
        ledger.totals.cacheHits++;
        fLine = record({ row: n, adapter: f.name, kind: 'finder', outcome: answerOutcome(email, person.domain), email, cached: true });
      } else {
        if (dryRun) { project(order, k, f.price + verifier.price); dry = true; break; }
        if (ledger.run.capped) {
          record({ row: n, adapter: '-', kind: 'row', outcome: 'not-attempted', reason: 'ceiling' });
          ceiling = true;
          break;
        }
        if (shouldStop()) { ledger.run.interrupted = true; break; }
        if (!mayCall(f.price)) {
          record({ row: n, adapter: f.name, kind: 'finder', outcome: 'refused-ceiling', error: refusal });
          ceiling = true;
          break;
        }
        let found;
        try {
          found = await f.find(person);
        } catch (e) {
          record({ row: n, adapter: f.name, kind: 'finder', outcome: 'error', error: String(e.message ?? e) });
          if (shouldStop()) { ledger.run.interrupted = true; break; }
          const why = struck(f.name, e);
          if (why) {
            dropped.add(f.name);
            ledger.run.dropped.push({ adapter: f.name, reason: why });
            record({ row: n, adapter: f.name, kind: 'finder', outcome: 'dropped', reason: why });
          }
          continue;
        }
        struck(f.name, null);
        email = found?.email ? String(found.email).trim().toLowerCase() : null;
        cache?.set(fKey, { email });
        const cost = email || f.billsOn === 'call' ? f.price : 0;
        fLine = record({ row: n, adapter: f.name, kind: 'finder', outcome: answerOutcome(email, person.domain), email, cost });
      }
      answered = true;
      if (fLine.outcome === 'miss') continue;
      // An address off the company's domain is never written, and is not worth verifying.
      if (fLine.outcome === 'domain-mismatch' || fLine.outcome === 'malformed-address') { waste(fLine); continue; }
      stat(f.name).hits++;

      const vKey = `verify:${verifier.name}:${email}`;
      const vMemo = cache?.get(vKey);
      let status;
      let vLine;
      if (vMemo !== undefined) {
        status = vMemo.status;
        ledger.totals.cacheHits++;
        vLine = record({ row: n, adapter: verifier.name, kind: 'verifier', outcome: status, email, cached: true });
      } else {
        if (dryRun) { project(order, k + 1, verifier.price, verifier.price); dry = true; break; }
        if (shouldStop()) { ledger.run.interrupted = true; break; }
        if (!mayCall(verifier.price)) {
          record({ row: n, adapter: verifier.name, kind: 'verifier', outcome: 'refused-ceiling', email, error: refusal });
          ceiling = true;
          break;
        }
        let vErr = null;
        let vWhy = null;
        try {
          status = (await verifier.verify(email))?.status ?? 'unknown';
          cache?.set(vKey, { status });
          struck(verifier.name, null);
          verifierErrors = 0;
        } catch (e) {
          status = 'error';
          vErr = String(e.message ?? e);
          if (shouldStop()) ledger.run.interrupted = true;
          verifierErrors++;
          vWhy = struck(verifier.name, e) ?? (verifierErrors >= VERIFIER_LIMIT ? `${VERIFIER_LIMIT} consecutive errors (${vErr})` : null);
        }
        vLine = record({ row: n, adapter: verifier.name, kind: 'verifier', outcome: status, email, cost: vErr ? 0 : verifier.price, error: vErr });
        if (vWhy) halt(n, verifier.name, 'verifier', vWhy);
      }
      if (status === 'valid') { accepted = { email, source: f.name, status }; break; }
      // A verifier outage is not a verdict: nothing was rejected, so nothing is counted as wasted, and
      // the next finder is not bought, because its answer could not be verified either.
      if (status === 'error') { unjudged = true; break; }
      waste(fLine);
      waste(vLine);
    }

    if (accepted) {
      enriched.push({ ...row, email: accepted.email, email_source: accepted.source, email_verifier: verifier.name, email_status: accepted.status });
    } else {
      if (dry) projected.add(personKey(row));
      if (dry) record({ row: n, adapter: '-', kind: 'row', outcome: 'not-attempted', reason: 'dry-run' });
      // No finder answered at all (each errored or was dropped): an outage, not a person without an address.
      // An address the verifier could not judge may be valid: re-run later, not give up on the person.
      const why = dry ? 'dry-run' : ledger.run.interrupted ? 'interrupted' : ceiling ? 'ceiling' : unjudged ? 'verifier-unavailable' : answered ? 'no-verified-address' : 'finders-unavailable';
      unresolved.push({ ...row, reason: why });
    }
  }

  if (dryRun) {
    const binds = maxCost == null ? 'no-ceiling' : proj.best > maxCost ? 'yes' : proj.worst > maxCost ? 'maybe' : 'no';
    ledger.projection = { ...proj, maxCost: maxCost ?? null, ceilingBinds: binds };
  }
  ledger.totals.enriched = enriched.length;
  ledger.totals.suppressed = skipped.length;
  ledger.totals.unresolved = unresolved.length;
  return { enriched, skipped, existing, unresolved, ledger };
}
