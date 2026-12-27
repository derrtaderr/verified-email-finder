// Minimal MCP server (stdio, newline-delimited JSON-RPC 2.0). Same engine, same refusals.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { resolve, relative, dirname, basename, join, isAbsolute, sep } from 'node:path';
import { prepare, execute, adviceFor, haltAdvice, validPrices, Refusal } from './run.js';
import { ADAPTERS } from './adapters/index.js';

// Every state the CLI prints as a warning, DROPPED, HALTED, interrupted or (suppression off), as a
// list an agent can read. Empty only when the run had none of them.
export function degradedStates(result, warnings) {
  const run = result.ledger.run;
  const count = (reason) => result.unresolved.filter((r) => r.reason === reason).length;
  const out = [];
  const errors = result.ledger.totals.errors;
  if (errors) {
    const by = Object.entries(result.ledger.byAdapter).filter(([, s]) => s.errors).map(([n, s]) => `${n} ${s.errors}`).join(', ');
    out.push(`outages ${errors}: ${by}; outages are never cached, re-run later to retry them`);
  }
  if (run.capped) out.push('capped: the ceiling refused a paid call and the run made no further paid calls');
  for (const d of run.dropped ?? []) out.push(`dropped ${d.adapter}: ${d.reason}; ${adviceFor(d.adapter, d.reason)}`);
  if (run.halted) out.push(`halted ${run.halted}; no further calls were made; ${haltAdvice(run.halted)}`);
  if (run.interrupted) out.push('interrupted: the run stopped early; re-run to continue');
  if (run.suppression === 'off') out.push('suppression off: no CRM check, people already in the CRM may have been bought');
  const down = count('finders-unavailable');
  if (down) out.push(`finders unavailable ${down} row(s): every finder errored; re-run later to retry them`);
  const unjudged = count('verifier-unavailable');
  if (unjudged) out.push(`verifier unavailable ${unjudged} row(s): the verifier errored, so these addresses were never judged; re-run later`);
  const crm = count('crm-unavailable');
  if (crm) out.push(`crm unavailable ${crm} row(s): not enriched; re-run once the CRM is reachable`);
  for (const w of warnings) out.push(`warning: ${w}`);
  return out;
}

// Reads and writes are confined to one root: the server's cwd, VERIFIED_EMAIL_FINDER_ROOT, or --root at start.
// Symlinks are resolved through the deepest existing ancestor, so a link cannot escape.
function confine(rootReal, p, label) {
  const abs = resolve(rootReal, p);
  let cur = abs;
  const rest = [];
  while (!existsSync(cur) && dirname(cur) !== cur) {
    let link = false;
    try { link = lstatSync(cur).isSymbolicLink(); } catch { /* nothing there */ }
    if (link) throw new Refusal(`${label} ${p} is a link to a missing file`);
    rest.unshift(basename(cur)); cur = dirname(cur); }
  const real = join(realpathSync(cur), ...rest);
  const rel = relative(rootReal, real);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Refusal(`${label} ${p} is outside the server root ${rootReal}`);
  return real;
}

const dollars = (n) => `$${n.toFixed(4)}`;
const cents = (n) => Math.round(n * 1e6) / 1e6;

// What the agent may spend is set by the person who starts the server (--max-cost, --prices,
// --allow-no-ceiling). The agent's own arguments can make a run stricter, never looser. A replay is
// free, so only live runs are held to it.
function spendingRules({ maxCost, prices = {}, allowNoCeiling = false }) {
  const problems = [];
  if (maxCost !== undefined && !(typeof maxCost === 'number' && Number.isFinite(maxCost) && maxCost >= 0)) problems.push('--max-cost must be a number of dollars >= 0');
  validPrices(prices, problems);
  if (problems.length) throw new Refusal(problems.join('\n'));
  let left = maxCost;
  const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  return {
    prices: (asked) => (asked === undefined ? prices : isObject(asked) ? { ...prices, ...asked } : asked),
    check(a, dryRun) {
      if (a.replay) return;
      if (isObject(a.prices)) {
        for (const [name, v] of Object.entries(a.prices)) {
          const floor = Object.hasOwn(ADAPTERS, name) ? prices[name] ?? ADAPTERS[name].price : undefined;
          if (typeof v === 'number' && v < floor) throw new Refusal(`price for "${name}" is below the ${dollars(floor)} this server uses; the person who runs the server can lower it with --prices`);
        }
      }
      if (dryRun) return;
      if (a.noCeiling === true && left !== undefined) throw new Refusal('noCeiling is off on this server: it was started with --max-cost; pass maxCost');
      if (a.noCeiling === true && !allowNoCeiling) throw new Refusal('noCeiling is off on this server; the person who runs it can allow it with --allow-no-ceiling. Pass maxCost');
      if (a.noCeiling !== true && (a.maxCost ?? undefined) === undefined && (left !== undefined || !allowNoCeiling)) throw new Refusal('maxCost is required for a real run');
      if (left !== undefined && Number(a.maxCost) > left) throw new Refusal(`maxCost ${a.maxCost} is over the ${dollars(left)} left on this server (its --max-cost covers every call until it restarts)`);
    },
    // The whole ceiling is held before the run and the unspent part given back after, so a run that
    // crashes counts in full.
    hold(p) {
      if (left === undefined || p.dryRun || p.mode !== 'live') return () => {};
      left = cents(left - p.maxCost);
      return (spent) => { left = Math.max(0, cents(left + p.maxCost - spent)); };
    },
  };
}

const schema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'leads CSV inside the server root, with first name, last name and domain columns (export headers such as First Name, Company Domain, Work Email are accepted)' },
    providers: { type: 'array', items: { type: 'string' }, description: 'finder adapters; run cheapest first' },
    verify: { type: 'string', description: 'verifier adapter; only its "valid" writes a row' },
    crm: { type: 'string', description: 'CRM adapter for suppression before spend' },
    maxCost: { type: 'number', description: 'hard ceiling in dollars; cannot be over what is left of the server\'s own --max-cost' },
    outDir: { type: 'string', description: 'output directory inside the server root (default: the root)' },
    replay: { type: 'string', description: 'directory of recorded responses inside the server root (keyless)' },
    noCeiling: { type: 'boolean', description: 'run without maxCost; refused unless the server was started with --allow-no-ceiling' },
    prices: { type: 'object', additionalProperties: { type: 'number', minimum: 0 }, description: 'per-call dollars by adapter name; can raise a price, never lower it' },
    fresh: { type: 'boolean', description: 'ignore cached answers (re-buys them)' },
    refind: { type: 'boolean', description: 'also enrich rows whose email cell already holds an address (skipped by default; a cell without @ such as N/A is blank)' },
    overwrite: { type: 'boolean', description: 'replace output files in outDir that verified-email-finder did not write' },
  },
  required: ['path', 'providers', 'verify'],
};

const RESULT = ' The result is JSON: complete is true only when degraded is empty; degraded lists every outage, cap, dropped or halted adapter, interrupt, suppression-off and unavailable-row state, plus each warning; warnings holds notices such as a removed stale lock or a second email column; run, columns, totals, byAdapter, projection and files follow. Do not report the run as done when complete is false. A crash is a JSON-RPC error, not a result.';
const TOOLS = [
  { name: 'enrich_csv', description: `Enrich a CSV on your own provider keys: verified-only writes, cache, CRM suppression before spend, hard cost ceiling, per-attempt ledger.${RESULT}`, inputSchema: schema },
  { name: 'plan_enrichment', description: `Dry run: no paid calls. CRM suppression and cache only; projects best and worst spend against the ceiling.${RESULT}`, inputSchema: schema },
];

export function createServer({ env = process.env, root, cache: ownersCache, ...limits } = {}) {
  const rules = spendingRules(limits);
  let queue = Promise.resolve();
  const rootReal = realpathSync(resolve(root ?? env.VERIFIED_EMAIL_FINDER_ROOT ?? process.cwd()));
  async function call(name, a = {}) {
    let p;
    const warnings = [];
    const waits = [];
    try {
      rules.check(a, name === 'plan_enrichment');
      const outDir = confine(rootReal, a.outDir ?? '.', 'outDir');
      // Saved answers count as bought and verified, so the agent never says where they are.
      if (a.cache !== undefined) throw new Refusal('cache is set by the person who runs the server, with --cache');
      const cache = ownersCache ? resolve(ownersCache) : confine(rootReal, '.verified-email-finder/cache.json', 'cache');
      const csv = a.path && confine(rootReal, a.path, 'path');
      // A refusal names the columns it found, so a file that is not a list is never opened.
      if (csv && !/\.csv$/i.test(csv)) throw new Refusal(`path ${a.path} is not a .csv file`);
      const replay = a.replay && confine(rootReal, a.replay, 'replay');
      p = prepare({
        surface: 'mcp', csv, providers: a.providers, verify: a.verify, crm: a.crm, maxCost: a.maxCost, noCeiling: a.noCeiling === true,
        out: outDir, cache, warn: (m) => warnings.push(m), notify: (m) => waits.push(m), replay, fresh: a.fresh === true, pricesObject: rules.prices(a.prices), overwrite: a.overwrite === true, refind: a.refind === true, dryRun: name === 'plan_enrichment',
      }, env);
      if (p.noCeiling && !p.dryRun) warnings.push('noCeiling: nothing caps spend on this run');
      const settle = rules.hold(p);
      const { result, paths } = await execute(p);
      settle(result.ledger.totals.spent);
      const r = result.ledger.run;
      const degraded = degradedStates(result, warnings);
      const body = {
        complete: degraded.length === 0, degraded, warnings, waits,
        run: { mode: r.mode, capped: r.capped, suppression: r.suppression, dropped: r.dropped, halted: r.halted, interrupted: !!r.interrupted },
        columns: { email: p.emailInfo?.used ?? null, alsoHoldingEmail: p.emailInfo?.also ?? [] },
        totals: result.ledger.totals, capped: r.capped, projection: result.ledger.projection, byAdapter: result.ledger.byAdapter, files: paths,
      };
      return { content: [{ type: 'text', text: JSON.stringify(body, null, 2) }], isError: false };
    } catch (e) {
      if (e instanceof Refusal) return { content: [{ type: 'text', text: `refused: ${e.message}` }], isError: true };
      throw e;
    } finally {
      p?.release?.();
    }
  }

  async function handle(msg) {
    const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
    if (msg.id === undefined || msg.id === null) return null; // notification
    switch (msg.method) {
      case 'initialize':
        return reply({ protocolVersion: msg.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'verified-email-finder', version: '0.1.0' } });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS });
      case 'tools/call': {
        const name = msg.params?.name;
        if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `unknown tool ${name}`);
        // One tool call at a time: runs that share a cache must not both buy the same answer.
        const run = queue.then(() => call(name, msg.params?.arguments));
        queue = run.catch(() => {});
        try { return reply(await run); } catch (e) { return fail(-32603, String(e.message ?? e)); }
      }
      default:
        return fail(-32601, `method not found: ${msg.method}`);
    }
  }
  return { handle };
}
