// Minimal MCP server (stdio, newline-delimited JSON-RPC 2.0). Same engine, same refusals.
import { existsSync, realpathSync } from 'node:fs';
import { resolve, relative, dirname, basename, join, isAbsolute, sep } from 'node:path';
import { prepare, execute, Refusal } from './run.js';

// Writes are confined to one root: the server's cwd, WATERFALL_ROOT, or --root at start.
// Symlinks are resolved through the deepest existing ancestor, so a link cannot escape.
function confine(rootReal, p, label) {
  const abs = resolve(rootReal, p);
  let cur = abs;
  const rest = [];
  while (!existsSync(cur) && dirname(cur) !== cur) { rest.unshift(basename(cur)); cur = dirname(cur); }
  const real = join(realpathSync(cur), ...rest);
  const rel = relative(rootReal, real);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Refusal(`${label} ${p} is outside the server root ${rootReal}`);
  return real;
}

const schema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'leads CSV with first name, last name and domain columns (export headers such as First Name, Company Domain, Work Email are accepted)' },
    providers: { type: 'array', items: { type: 'string' }, description: 'finder adapters; run cheapest first' },
    verify: { type: 'string', description: 'verifier adapter; only its "valid" writes a row' },
    crm: { type: 'string', description: 'CRM adapter for suppression before spend' },
    maxCost: { type: 'number', description: 'hard ceiling in dollars' },
    outDir: { type: 'string', description: 'output directory inside the server root (default: the root)' },
    cache: { type: 'string', description: 'cache file inside the server root (default: .waterfall/cache.json)' },
    replay: { type: 'string', description: 'directory of recorded responses (keyless)' },
    noCeiling: { type: 'boolean', description: 'run without maxCost; required to be explicit for a real run' },
    prices: { type: 'object', additionalProperties: { type: 'number', minimum: 0 }, description: 'per-call dollars by adapter name' },
    fresh: { type: 'boolean', description: 'ignore cached answers (re-buys them)' },
    refind: { type: 'boolean', description: 'also enrich rows whose email cell already holds an address (skipped by default; a cell without @ such as N/A is blank)' },
    overwrite: { type: 'boolean', description: 'replace output files in outDir that waterfall did not write' },
  },
  required: ['path', 'providers', 'verify'],
};

const TOOLS = [
  { name: 'enrich_csv', description: 'Enrich a CSV on your own provider keys: verified-only writes, cache, CRM suppression before spend, hard cost ceiling, per-attempt ledger.', inputSchema: schema },
  { name: 'plan_enrichment', description: 'Dry run: no paid calls. CRM suppression and cache only; projects best and worst spend against the ceiling.', inputSchema: schema },
];

export function createServer({ env = process.env, root } = {}) {
  let queue = Promise.resolve();
  const rootReal = realpathSync(resolve(root ?? env.WATERFALL_ROOT ?? process.cwd()));
  async function call(name, a = {}) {
    let p;
    try {
      const outDir = confine(rootReal, a.outDir ?? '.', 'outDir');
      const cache = confine(rootReal, a.cache ?? '.waterfall/cache.json', 'cache');
      p = prepare({
        surface: 'mcp', csv: a.path && resolve(rootReal, a.path), providers: a.providers, verify: a.verify, crm: a.crm, maxCost: a.maxCost, noCeiling: a.noCeiling === true,
        out: outDir, cache, replay: a.replay && resolve(rootReal, a.replay), fresh: a.fresh === true, pricesObject: a.prices, overwrite: a.overwrite === true, refind: a.refind === true, dryRun: name === 'plan_enrichment',
      }, env);
      const { result, paths } = await execute(p);
      const body = { totals: result.ledger.totals, capped: result.ledger.run.capped, projection: result.ledger.projection, byAdapter: result.ledger.byAdapter, files: paths };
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
        return reply({ protocolVersion: msg.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'waterfall', version: '0.1.0' } });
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
