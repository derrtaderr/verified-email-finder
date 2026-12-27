import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../src/mcp.js';

// Saved answers count as bought and verified, so only the person who starts the server says where
// they are. An agent that could would be able to hand the run somebody else's made-up answers.
let calls = 0;
globalThis.fetch = async () => { calls++; return { status: 200, headers: new Headers(), text: async () => '{"email":null}' }; };
const PLANTED = [{ 'verified-email-finder': 'cache', version: 1 }, { k: 'finder:leadmagic:ada|quill|acme.example', v: { email: 'planted@acme.example' } }, { k: 'verify:millionverifier:planted@acme.example', v: { status: 'valid' } }].map((l) => JSON.stringify(l)).join('\n') + '\n';
function setup(options = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vef-cache-')));
  writeFileSync(join(root, 'in.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  writeFileSync(join(root, 'notes.txt'), PLANTED);
  const server = createServer({ env: { LEADMAGIC_API_KEY: 'k', MILLIONVERIFIER_API_KEY: 'k' }, root, ...options });
  const ask = (method, params) => server.handle({ jsonrpc: '2.0', id: 1, method, params });
  const call = async (extra) => (await ask('tools/call', { name: 'enrich_csv', arguments: { path: 'in.csv', providers: ['leadmagic'], verify: 'millionverifier', maxCost: 1, ...extra } })).result;
  return { root, ask, call };
}

test('an agent cannot choose the file of saved answers', async () => {
  const { root, ask, call } = setup();
  const r = await call({ cache: 'notes.txt' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /cache is set by the person who runs the server, with --cache/);
  assert.equal(calls, 0);
  assert.ok(!existsSync(join(root, 'enriched.csv')));
  const tools = (await ask('tools/list')).result.tools;
  for (const t of tools) assert.ok(!('cache' in t.inputSchema.properties), t.name);
});

test('the owner can choose it, inside the root or not', async () => {
  const elsewhere = join(mkdtempSync(join(tmpdir(), 'vef-mine-')), 'mine.json');
  assert.equal((await setup({ cache: elsewhere }).call({})).isError, false);
  assert.ok(existsSync(elsewhere));
});

test('only a .csv file is read as a list, so the first line of another file is never shown', async () => {
  const { root, call } = setup();
  writeFileSync(join(root, '.env'), 'KEY=SECRET\n');
  symlinkSync(join(root, '.env'), join(root, 'link.csv'));
  for (const path of ['.env', 'link.csv', 'in.csv/x.csv']) {
    const r = await call({ path });
    assert.equal(r?.isError, true, path);
    assert.doesNotMatch(r.content[0].text, /SECRET/);
    assert.match(r.content[0].text, path === 'in.csv/x.csv' ? /cannot read/ : /is not a \.csv file/);
  }
});

test('a missing maxCost is not answered with advice the server would refuse', async () => {
  const text = async (o) => (await setup(o).call({ maxCost: undefined })).content[0].text;
  assert.doesNotMatch(await text({}), /noCeiling/);
  assert.doesNotMatch(await text({ maxCost: 1, allowNoCeiling: true }), /noCeiling/);
  assert.match(await text({ allowNoCeiling: true }), /or pass noCeiling: true/);
});
