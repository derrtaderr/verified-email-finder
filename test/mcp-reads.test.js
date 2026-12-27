import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/mcp.js';

// An agent can be steered by text in a file it reads, so the server reads only inside its root too.
const recordings = fileURLToPath(new URL('./fixtures/recordings', import.meta.url));
function setup() {
  const parent = mkdtempSync(join(tmpdir(), 'vef-reads-'));
  const root = join(parent, 'root');
  mkdirSync(root);
  cpSync(recordings, join(root, 'rec'), { recursive: true });
  writeFileSync(join(root, 'in.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  writeFileSync(join(parent, 'secret.txt'), '//registry/:_authToken=npm_SECRET\n');
  mkdirSync(join(parent, 'rec'));
  writeFileSync(join(parent, 'rec', 'a.json'), 'SECRET not json');
  const server = createServer({ env: {}, root });
  const call = async (extra, name = 'enrich_csv') => (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { path: 'in.csv', providers: ['leadmagic'], verify: 'millionverifier', replay: 'rec', maxCost: 1, ...extra } } })).result;
  return { parent, root, call };
}

test('a list or a replay folder outside the root is refused, and its content is not shown', async () => {
  const { parent, root, call } = setup();
  symlinkSync(join(parent, 'secret.txt'), join(root, 'link.csv'));
  for (const extra of [{ path: join(parent, 'secret.txt') }, { path: '../secret.txt' }, { path: 'link.csv' }, { replay: join(parent, 'rec') }, { replay: '../rec' }]) {
    for (const tool of ['enrich_csv', 'plan_enrichment']) {
      const r = await call(extra, tool);
      assert.equal(r.isError, true, JSON.stringify(extra));
      assert.match(r.content[0].text, /(path|replay) .* is outside the server root/);
      assert.doesNotMatch(r.content[0].text, /SECRET/);
    }
  }
  assert.equal((await call({})).isError, false);
});

test('a link to a file that does not exist yet is refused before anything is bought', async () => {
  const { parent, root, call } = setup();
  mkdirSync(join(root, '.verified-email-finder'));
  symlinkSync(join(parent, 'planted.json'), join(root, '.verified-email-finder', 'cache.json'));
  const r = await call({});
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /cache .* is a link to a missing file/);
  assert.ok(!existsSync(join(parent, 'planted.json')));
});

test('a replay file that is not JSON refuses by name, without printing what is in it', async () => {
  const { root, call } = setup();
  writeFileSync(join(root, 'rec', 'zz.json'), 'SECRET not json');
  const r = await call({});
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /zz\.json is not a recordings file/);
  assert.doesNotMatch(r.content[0].text, /SECRET/);
});
