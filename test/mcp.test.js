import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixturesIn } from './fixtures-in.js';
import { createServer } from '../src/mcp.js';

const TMPROOT = realpathSync(tmpdir());
const fx = fixturesIn(TMPROOT);

const args = (out) => ({ path: fx('leads.csv'), providers: ['hunter', 'leadmagic'], verify: 'millionverifier', replay: fx('recordings'), outDir: out, maxCost: 1 });

test('initialize advertises tools', async () => {
  const s = createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') });
  const r = await s.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  assert.equal(r.id, 1);
  assert.equal(r.result.serverInfo.name, 'verified-email-finder');
  assert.ok(r.result.capabilities.tools);
});

test('tools/list exposes enrich_csv and plan_enrichment with schemas', async () => {
  const r = await createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') }).handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = r.result.tools.map((t) => t.name);
  assert.deepEqual(names, ['enrich_csv', 'plan_enrichment']);
  for (const t of r.result.tools) assert.deepEqual(t.inputSchema.required, ['path', 'providers', 'verify']);
});

test('enrich_csv runs the same engine and returns totals and file paths', async () => {
  const out = mkdtempSync(join(tmpdir(), 'wf-mcp-'));
  const r = await createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') }).handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'enrich_csv', arguments: args(out) } });
  assert.equal(r.result.isError, false);
  const body = JSON.parse(r.result.content[0].text);
  assert.equal(body.totals.enriched, 1);
  assert.equal(body.files.enriched, join(realpathSync(out), 'enriched.csv'));
});

test('plan_enrichment is a dry run with a projection', async () => {
  const out = mkdtempSync(join(tmpdir(), 'wf-mcp-'));
  const r = await createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') }).handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'plan_enrichment', arguments: args(out) } });
  const body = JSON.parse(r.result.content[0].text);
  assert.equal(body.totals.spent, 0);
  assert.equal(body.projection.rowsNeedingSpend, 2);
});

test('a refusal (missing keys in live mode) is isError with the reason, nothing spent', async () => {
  const a = args(mkdtempSync(join(tmpdir(), 'wf-mcp-')));
  delete a.replay;
  const r = await createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') }).handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'enrich_csv', arguments: a } });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /HUNTER_API_KEY/);
});

test('unknown tool and unknown method are JSON-RPC errors; notifications get no reply', async () => {
  const s = createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') });
  assert.equal((await s.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'nope', arguments: {} } })).error.code, -32602);
  assert.equal((await s.handle({ jsonrpc: '2.0', id: 7, method: 'what' })).error.code, -32601);
  assert.equal(await s.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('the bin speaks newline-delimited JSON-RPC over stdio', async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../bin/verified-email-finder-mcp.js', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'] });
  const reply = new Promise((res) => {
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; if (buf.includes('\n')) res(JSON.parse(buf.split('\n')[0])); });
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  const r = await reply;
  child.kill();
  assert.equal(r.result.tools.length, 2);
});

test('enrich_csv without maxCost refuses unless noCeiling is true, like the CLI', async () => {
  const s = createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') });
  const a = args(mkdtempSync(join(tmpdir(), 'wf-mcp-')));
  delete a.maxCost;
  const r = await s.handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'enrich_csv', arguments: a } });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /maxCost is required for a real run \(or pass noCeiling: true\)/);
  const ok = await s.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'enrich_csv', arguments: { ...a, noCeiling: true } } });
  assert.equal(ok.result.isError, false, ok.result.content[0].text);
  const plan = await s.handle({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'plan_enrichment', arguments: a } });
  assert.equal(plan.result.isError, false);
});

test('MCP takes prices (validated like the CLI) and fresh', async () => {
  const s = createServer({ env: {}, root: TMPROOT, cache: join(mkdtempSync(join(tmpdir(), 'wf-cache-')), 'cache.json') });
  const out = mkdtempSync(join(tmpdir(), 'wf-mcp-'));
  const bad = await s.handle({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'enrich_csv', arguments: { ...args(out), prices: { hunter: '0.05' } } } });
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0].text, /price for "hunter" must be a finite number >= 0/);
  const good = await s.handle({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'enrich_csv', arguments: { ...args(out), prices: { hunter: 0.001 }, fresh: true } } });
  assert.equal(good.result.isError, false, good.result.content[0].text);
  const tools = (await s.handle({ jsonrpc: '2.0', id: 13, method: 'tools/list' })).result.tools;
  for (const k of ['prices', 'fresh', 'noCeiling']) assert.ok(tools[0].inputSchema.properties[k], k);
});
