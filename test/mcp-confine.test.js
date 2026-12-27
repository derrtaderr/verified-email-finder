import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/mcp.js';

// Run from a scratch cwd, so even a build without confinement cannot write into the repo.
process.chdir(mkdtempSync(join(tmpdir(), 'wf-cwd-')));
const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const base = { path: fx('leads.csv'), providers: ['leadmagic'], verify: 'millionverifier', replay: fx('recordings'), maxCost: 1 };
let id = 0;
async function call(server, extra) {
  const r = await server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'enrich_csv', arguments: { ...base, ...extra } } });
  return { isError: r.result.isError, text: r.result.content[0].text };
}
// The root sits inside its own scratch parent, so '..' escapes land somewhere unique per run.
const setup = () => {
  const root = join(mkdtempSync(join(tmpdir(), 'wf-parent-')), 'root');
  mkdirSync(root);
  return { root, server: createServer({ env: {}, root }) };
};

test('outDir with .. that leaves the root is refused and nothing is created', async () => {
  const { root, server } = setup();
  const r = await call(server, { outDir: '../escape-out' });
  assert.equal(r.isError, true);
  assert.match(r.text, /outDir .* is outside the server root/);
  assert.ok(!existsSync(join(root, '..', 'escape-out')));
});

test('an absolute outDir or cache outside the root is refused', async () => {
  const { server } = setup();
  const elsewhere = mkdtempSync(join(tmpdir(), 'wf-elsewhere-'));
  assert.match((await call(server, { outDir: elsewhere })).text, /outDir .* is outside the server root/);
  const r = await call(server, { cache: join(elsewhere, 'cache.json') });
  assert.match(r.text, /cache .* is outside the server root/);
  assert.ok(!existsSync(join(elsewhere, 'cache.json')));
});

test('a symlink inside the root that points outside is refused', async () => {
  const { root, server } = setup();
  const elsewhere = mkdtempSync(join(tmpdir(), 'wf-elsewhere-'));
  symlinkSync(elsewhere, join(root, 'link'));
  const r = await call(server, { outDir: 'link/out' });
  assert.match(r.text, /outDir .* is outside the server root/);
  assert.ok(!existsSync(join(elsewhere, 'out')));
});

test('relative paths resolve inside the root, and defaults land in the root', async () => {
  const { root, server } = setup();
  const r = await call(server, { outDir: 'runs/one' });
  assert.equal(r.isError, false, r.text);
  assert.ok(existsSync(join(root, 'runs/one/ledger.json')));
  assert.ok(existsSync(join(root, '.verified-email-finder/cache.json')));
});

test('an unrelated existing JSON file as the cache is refused and left untouched', async () => {
  const { root, server } = setup();
  writeFileSync(join(root, 'package.json'), '{"name":"not-a-cache"}\n');
  const r = await call(server, { cache: 'package.json' });
  assert.equal(r.isError, true);
  assert.match(r.text, /is not a verified-email-finder cache/);
  assert.equal(readFileSync(join(root, 'package.json'), 'utf8'), '{"name":"not-a-cache"}\n');
});

test('an unrelated ledger.json in outDir is refused unless overwrite: true', async () => {
  const { root, server } = setup();
  mkdirSync(join(root, 'out'));
  writeFileSync(join(root, 'out', 'ledger.json'), '{"theirs": 1}\n');
  const r = await call(server, { outDir: 'out' });
  assert.equal(r.isError, true);
  assert.match(r.text, /holds ledger.json not written by verified-email-finder; pass overwrite: true to replace/);
  assert.equal((await call(server, { outDir: 'out', overwrite: true })).isError, false);
});

test('the root can be declared with VERIFIED_EMAIL_FINDER_ROOT', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wf-root-'));
  const server = createServer({ env: { VERIFIED_EMAIL_FINDER_ROOT: root } });
  assert.equal((await call(server, {})).isError, false);
  assert.ok(existsSync(join(root, 'ledger.json')));
});

test('concurrent tool calls sharing a cache are serialized: the second buys nothing', async () => {
  const { server } = setup();
  const [a, b] = await Promise.all([call(server, { outDir: 'a' }), call(server, { outDir: 'b' })]);
  assert.equal(a.isError, false, a.text);
  assert.equal(b.isError, false, b.text);
  const spent = [JSON.parse(a.text).totals.spent, JSON.parse(b.text).totals.spent].sort();
  assert.equal(spent[0], 0, 'one run is served entirely from the cache the other filled');
  assert.ok(spent[1] > 0);
});
