import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir, hostname } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/mcp.js';

// N7: the MCP result carries every degraded state the CLI reports, so an agent cannot say "done"
// over a run that dropped a provider, halted, ran without suppression, or broke a stale lock.
const TMPROOT = realpathSync(tmpdir());
const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const PEOPLE = [['Ada', 'Quill'], ['Bo', 'Reed'], ['Cy', 'Vale']];
const unauthorized = { status: 401, body: { message: 'invalid api key' } };

function scene(recordings) {
  const d = mkdtempSync(join(TMPROOT, 'wf-deg-'));
  writeFileSync(join(d, 'leads.csv'), 'first_name,last_name,domain\n' + PEOPLE.map(([f, l]) => `${f},${l},acme.example`).join('\n') + '\n');
  mkdirSync(join(d, 'rec'));
  writeFileSync(join(d, 'rec', 'r.json'), JSON.stringify(recordings));
  return d;
}
const leadmagic401 = PEOPLE.map(([f, l]) => ({ request: { method: 'POST', url: 'https://api.leadmagic.io/v1/people/email-finder', body: { first_name: f, last_name: l, domain: 'acme.example' } }, response: unauthorized }));
const hubspot401 = PEOPLE.map(([f, l]) => ({ request: { method: 'POST', url: 'https://api.hubapi.com/crm/v3/objects/contacts/search', body: { filterGroups: [{ filters: [
  { propertyName: 'firstname', operator: 'EQ', value: f }, { propertyName: 'lastname', operator: 'EQ', value: l }, { propertyName: 'hs_email_domain', operator: 'EQ', value: 'acme.example' }] }], properties: ['email'], limit: 1 } }, response: unauthorized }));

async function enrich(d, extra = {}) {
  const s = createServer({ env: {}, root: TMPROOT, cache: join(d, 'cache.json') });
  const r = await s.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'enrich_csv', arguments: {
    path: join(d, 'leads.csv'), providers: ['leadmagic'], verify: 'millionverifier', replay: join(d, 'rec'), outDir: join(d, 'out'), maxCost: 1, ...extra } } });
  assert.equal(r.result.isError, false, r.result.content[0].text);
  return JSON.parse(r.result.content[0].text);
}

test('a dropped finder is in the MCP result, as run.dropped and in degraded', async () => {
  const body = await enrich(scene(leadmagic401));
  assert.deepEqual(body.run.dropped.map((x) => x.adapter), ['leadmagic']);
  assert.ok(body.degraded.some((x) => /dropped leadmagic: 3 consecutive auth failures.*LEADMAGIC_API_KEY/.test(x)), body.degraded.join(' | '));
  assert.ok(body.degraded.some((x) => /finders unavailable 3/.test(x)));
  assert.equal(body.complete, false);
});

test('a halted run and suppression off are in the MCP result', async () => {
  const halted = await enrich(scene(hubspot401), { crm: 'hubspot' });
  assert.match(halted.run.halted, /hubspot: 3 consecutive auth failures/);
  assert.ok(halted.degraded.some((x) => /halted hubspot: .*HUBSPOT_ACCESS_TOKEN/.test(x)));
  assert.equal(halted.run.interrupted, false);
  const d = mkdtempSync(join(TMPROOT, 'wf-deg-'));
  cpSync(fx('recordings'), join(d, 'rec'), { recursive: true });
  writeFileSync(join(d, 'leads.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  const off = await enrich(d);
  assert.equal(off.run.suppression, 'off');
  assert.ok(off.degraded.some((x) => /suppression off/.test(x)));
});

test('a stale lock broken at start is a warning in the MCP result', async () => {
  const d = mkdtempSync(join(TMPROOT, 'wf-deg-'));
  cpSync(fx('recordings'), join(d, 'rec'), { recursive: true });
  writeFileSync(join(d, 'leads.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(join(d, 'cache.json.lock'), JSON.stringify({ pid: dead, startedAt: '2026-01-01T00:00:00.000Z', host: hostname() }) + '\n');
  const body = await enrich(d, { crm: undefined });
  assert.ok(body.warnings.some((x) => /removed a stale cache lock left by pid \d+/.test(x)), JSON.stringify(body.warnings));
  assert.ok(body.degraded.some((x) => /removed a stale cache lock/.test(x)));
});

test('a clean run says complete with nothing degraded', async () => {
  const d = mkdtempSync(join(TMPROOT, 'wf-deg-'));
  cpSync(fx('recordings'), join(d, 'rec'), { recursive: true });
  writeFileSync(join(d, 'leads.csv'), 'first_name,last_name,domain\nBo,Reed,acme.example\n');
  writeFileSync(join(d, 'rec', 'crm.json'), JSON.stringify([{ request: { method: 'POST', url: 'https://api.hubapi.com/crm/v3/objects/contacts/search', body: { filterGroups: [{ filters: [
    { propertyName: 'firstname', operator: 'EQ', value: 'Bo' }, { propertyName: 'lastname', operator: 'EQ', value: 'Reed' }, { propertyName: 'hs_email_domain', operator: 'EQ', value: 'acme.example' }] }], properties: ['email'], limit: 1 } }, response: { status: 200, body: { results: [] } } }]));
  const body = await enrich(d, { crm: 'hubspot' });
  assert.deepEqual(body.degraded, []);
  assert.deepEqual(body.warnings, []);
  assert.equal(body.complete, true);
});

// F10: the tools describe the result an agent must read, and the body carries no field that can
// never be set (a crash is a JSON-RPC error, never a result body).
test('tool descriptions name complete, degraded and warnings; run has no dead crashed field', async () => {
  const tools = (await createServer({ env: {}, root: TMPROOT }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools;
  for (const t of tools) for (const w of ['complete', 'degraded', 'warnings']) assert.match(t.description, new RegExp(`\\b${w}\\b`), `${t.name}: ${w}`);
  const d = mkdtempSync(join(TMPROOT, 'wf-deg-'));
  cpSync(fx('recordings'), join(d, 'rec'), { recursive: true });
  writeFileSync(join(d, 'leads.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  const body = await enrich(d);
  assert.ok(!('crashed' in body.run), JSON.stringify(body.run));
});
