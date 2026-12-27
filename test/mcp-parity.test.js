import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, degradedStates } from '../src/mcp.js';
import { runWaterfall } from '../src/engine.js';
import { summarize } from '../src/run.js';
import { finder, verifier, crm, person } from './helpers.js';

// F1: an MCP run whose verifier was down must not say complete. And every state the CLI summary
// prints must appear in the MCP result, so a new CLI state without an MCP line fails here.
const TMPROOT = realpathSync(tmpdir());
const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));

test('MCP: verifier down for an address -> complete false, outages and verifier-unavailable named', async () => {
  const d = mkdtempSync(join(TMPROOT, 'wf-par-'));
  cpSync(fx('recordings'), join(d, 'rec'), { recursive: true });
  writeFileSync(join(d, 'rec', 'zz-verifier-down.json'), JSON.stringify([{ request: { method: 'GET', url: 'https://api.millionverifier.com/api/v3/?api=REDACTED&email=ada.quill%40acme.example&timeout=10' }, response: { status: 500, body: { error: 'internal' } } }]));
  writeFileSync(join(d, 'leads.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  const s = createServer({ env: {}, root: TMPROOT, cache: join(d, 'cache.json') });
  const r = await s.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'enrich_csv', arguments: {
    path: join(d, 'leads.csv'), providers: ['leadmagic'], verify: 'millionverifier', replay: join(d, 'rec'), outDir: join(d, 'out'), maxCost: 1 } } });
  const body = JSON.parse(r.result.content[0].text);
  assert.equal(body.totals.errors, 1);
  assert.equal(body.complete, false);
  assert.ok(body.degraded.some((x) => /^outages 1: millionverifier 1/.test(x)), body.degraded.join(' | '));
  assert.ok(body.degraded.some((x) => /verifier unavailable 1/.test(x)), body.degraded.join(' | '));
});

// Summary lines that state results, never a degraded state on their own.
const NEUTRAL = [/^verified-email-finder /, /^ {2}ladder /, /^ {2}enriched /, /^ {2}skipped in CRM /, /^ {2}unresolved /, /^ {2}would need spend /,
  /^ {2}spent \$/, /^ {2}cache hits /, /^ {4}\S+ +\d+ calls /, /^ {2}ledger -> /, /^ {2}projected spend /, /^ {2}note: a dry run /];
// Informational lines: true and useful, and the run is still complete.
const INFO = [/^ {2}already had an email /, /^ {2}spent across \d+ runs /, /^ {2}email column /];

const down = (status = 500) => Object.assign(new Error(`HTTP ${status}`), { status });
const v = (verdicts = { 'ada@acme.example': 'valid', 'bo@acme.example': 'valid' }) => verifier('v', 0.002, verdicts);
const rows = () => [person('Ada', 'Quill'), person('Bo', 'Reed'), person('Cy', 'Vale'), person('Di', 'Moss')];
const SCENARIOS = {
  'verifier down': () => ({ finders: [finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' })], verifier: v({ 'ada@acme.example': down() }) }),
  'finder down, next answers': () => ({ finders: [finder('a', 0.01, { 'Ada Quill': down() }), finder('b', 0.02, { 'Ada Quill': 'ada@acme.example' })], verifier: v() }),
  'finders unavailable': () => ({ finders: [finder('a', 0.01, { 'Ada Quill': down(), 'Bo Reed': down() })], verifier: v() }),
  'finder dropped': () => ({ finders: [finder('a', 0.01, Object.fromEntries(rows().map((p) => [`${p.first_name} ${p.last_name}`, down(401)])))], verifier: v() }),
  'verifier halted': () => ({ finders: [finder('a', 0.01, { 'Ada Quill': 'ada@acme.example', 'Bo Reed': 'bo@acme.example', 'Cy Vale': 'cy@acme.example' })], verifier: v({ 'ada@acme.example': down(401), 'bo@acme.example': down(401), 'cy@acme.example': down(401) }) }),
  'crm halted': () => ({ finders: [finder('a', 0.01, {})], verifier: v(), crm: crm('c', Object.fromEntries(rows().map((p) => [`${p.first_name} ${p.last_name}`, down(401)]))) }),
  'crm unavailable': () => ({ finders: [finder('a', 0.01, {})], verifier: v(), crm: crm('c', { 'Ada Quill': down(429) }) }),
  capped: () => ({ finders: [finder('a', 0.01, { 'Ada Quill': 'ada@acme.example', 'Bo Reed': 'bo@acme.example' })], verifier: v(), maxCost: 0.012 }),
  'no crm, clean': () => ({ finders: [finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' })], verifier: v() }),
  'already had an email': () => ({ finders: [finder('a', 0.01, {})], verifier: v(), crm: crm('c', {}), rows: [{ ...person('Ada', 'Quill'), email: 'a@acme.example' }] }),
  'dry run': () => ({ finders: [finder('a', 0.01, {})], verifier: v(), crm: crm('c', {}), dryRun: true }),
  'email column named': () => ({ finders: [finder('a', 0.01, {})], verifier: v(), crm: crm('c', {}), p: { emailInfo: { used: 'Email', also: [] } } }),
  interrupted: () => ({ finders: [finder('a', 0.01, {})], verifier: v(), crm: crm('c', {}), shouldStop: () => true }),
};

for (const [name, make] of Object.entries(SCENARIOS)) {
  test(`parity: every degraded state the CLI prints is in the MCP result (${name})`, async () => {
    const s = make();
    const result = await runWaterfall({ rows: s.rows ?? rows(), maxCost: s.maxCost ?? 1, mode: 'replay', ...s });
    const text = summarize({ mode: 'replay', dryRun: !!s.dryRun, maxCost: s.maxCost ?? 1, ...s.p }, result, { ledger: 'ledger.json' });
    const degraded = degradedStates(result, []);
    const joined = degraded.join('\n').toLowerCase();
    for (const line of text.trimEnd().split('\n')) {
      if (INFO.some((re) => re.test(line))) continue;
      if (NEUTRAL.some((re) => re.test(line))) {
        const out = line.match(/outages (\d+),/);
        if (out && Number(out[1]) > 0) assert.match(joined, new RegExp(`outages ${out[1]}`), `${name}: "${line}"`);
        if (/capped yes/.test(line)) assert.match(joined, /capped/, name);
        if (/\(suppression off\)/.test(line)) assert.match(joined, /suppression off/, name);
        continue;
      }
      // Any other line is a state: its first three words must head a degraded line.
      const head = line.trim().split(/\s+/).slice(0, 3).join(' ').toLowerCase();
      assert.ok(joined.includes(head), `${name}: CLI line "${line.trim()}" has no MCP degraded line (${degraded.join(' | ')})`);
    }
    if (result.ledger.run.interrupted) assert.match(joined, /interrupted/, name);
    if (name === 'already had an email') assert.deepEqual(degraded, [], 'informational only');
  });
}
