import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/mcp.js';

// The person who starts the server sets what an agent may spend. The agent's own arguments can only
// make it stricter.
const env = { LEADMAGIC_API_KEY: 'k', MILLIONVERIFIER_API_KEY: 'k' };
let calls = 0;
let broken = false;
globalThis.fetch = async (url) => {
  calls++;
  if (broken) writeFileSync(broken, 'not a cache\n'); // the next save fails, so the run crashes after buying
  const body = String(url).includes('leadmagic') ? { email: `p${calls}@acme.example` } : { result: 'ok', resultcode: 1 };
  return { status: 200, headers: new Headers(), text: async () => JSON.stringify(body) };
};
function setup(options = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vef-spend-')));
  const server = createServer({ env, root, ...options });
  let n = 0;
  const call = async (extra) => {
    calls = 0;
    writeFileSync(join(root, `in${++n}.csv`), `first_name,last_name,domain\nAda${'abcdefgh'[n]},Quill,acme.example\n`);
    const r = await server.handle({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name: 'enrich_csv', arguments: { path: `in${n}.csv`, providers: ['leadmagic'], verify: 'millionverifier', maxCost: 1, ...extra } } });
    return { ok: !!r.result && !r.result.isError, text: r.result?.content[0].text ?? r.error.message, crashed: !!r.error, calls };
  };
  return { root, call };
}

test('an agent cannot lower a price to get past the ceiling; it can raise one', async () => {
  const { call } = setup();
  const r = await call({ maxCost: 0, prices: { leadmagic: 0, millionverifier: 0 } });
  assert.equal(r.ok, false);
  assert.equal(r.calls, 0);
  assert.match(r.text, /price for "leadmagic" is below the \$0\.0100 this server uses; the person who runs the server can lower it with --prices/);
  const up = await call({ prices: { leadmagic: 0.05 } });
  assert.equal(up.ok, true, up.text);
  assert.equal(JSON.parse(up.text).totals.spent, 0.0508);
});

test("the owner's own lower price is used", async () => {
  const r = await setup({ prices: { leadmagic: 0.004 } }).call({});
  assert.equal(JSON.parse(r.text).totals.spent, 0.0048);
});

test('an agent cannot turn the ceiling off unless the owner allows it', async () => {
  const no = await setup().call({ maxCost: undefined, noCeiling: true });
  assert.equal(no.ok, false);
  assert.equal(no.calls, 0);
  assert.match(no.text, /noCeiling is off on this server; the person who runs it can allow it with --allow-no-ceiling/);
  assert.equal((await setup({ allowNoCeiling: true }).call({ maxCost: undefined, noCeiling: true })).ok, true);
});

test("the owner's --max-cost holds over every call the agent makes", async () => {
  const { call } = setup({ maxCost: 0.02 });
  assert.match((await call({ maxCost: 1 })).text, /maxCost 1 is over the \$0\.0200 left on this server/);
  assert.equal((await call({ maxCost: 0.02 })).ok, true); // spends 0.0108
  const second = await call({ maxCost: 0.02 });
  assert.equal(second.calls, 0);
  assert.match(second.text, /over the \$0\.0092 left/);
  assert.match((await setup({ maxCost: 0.02, allowNoCeiling: true }).call({ maxCost: undefined, noCeiling: true })).text, /noCeiling is off on this server/);
});

test('a run that crashes after buying counts its whole ceiling as spent', async () => {
  const { root, call } = setup({ maxCost: 1 });
  mkdirSync(join(root, '.verified-email-finder'));
  broken = join(root, '.verified-email-finder', 'cache.json');
  const r = await call({ maxCost: 0.6 });
  broken = false;
  assert.equal(r.crashed, true, r.text);
  assert.match((await call({ maxCost: 0.6 })).text, /over the \$0\.4000 left/);
});

test('the server command takes the three options and refuses bad ones', () => {
  const bin = fileURLToPath(new URL('../bin/verified-email-finder-mcp.js', import.meta.url));
  const { root } = setup();
  writeFileSync(join(root, 'p.json'), '{"leadmagic":0.004}');
  const ask = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'enrich_csv', arguments: { path: 'x.csv', providers: ['leadmagic'], verify: 'millionverifier', maxCost: 5 } } }) + '\n';
  const run = (...a) => spawnSync(process.execPath, [bin, '--root', root, ...a], { input: ask, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  assert.match(run('--max-cost', '2', '--prices', join(root, 'p.json'), '--allow-no-ceiling').stdout, /over the \$2\.0000 left/);
  for (const a of [['--max-cost', 'lots'], ['--max-cost'], ['--max-cost', ''], ['--prices', join(root, 'none.json')], ['--maxcost', '2'], ['--cache', ''], ['--root', '']]) {
    const r = run(...a);
    assert.equal(r.status, 2, a.join(' '));
    assert.match(r.stderr, /^refused: /);
  }
});
