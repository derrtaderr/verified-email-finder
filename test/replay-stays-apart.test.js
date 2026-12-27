import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixturesIn } from './fixtures-in.js';
import { createServer } from '../src/mcp.js';

// Recorded answers are for trying the tool. A real run must never take one as bought and verified.
let calls = 0;
globalThis.fetch = async () => { calls++; return { status: 200, headers: new Headers(), text: async () => '{"email":null}' }; };

test('a real run never uses an answer that came from a replay, even in the same cache', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vef-apart-')));
  const server = createServer({ env: { LEADMAGIC_API_KEY: 'k', MILLIONVERIFIER_API_KEY: 'k' }, root });
  writeFileSync(join(root, 'in.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  const call = async (extra) => JSON.parse((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'enrich_csv', arguments: { path: 'in.csv', providers: ['leadmagic'], verify: 'millionverifier', maxCost: 1, ...extra } } })).result.content[0].text);
  const replay = fixturesIn(root)('recordings');
  const first = await call({ replay });
  assert.equal(first.totals.enriched, 1);
  assert.equal(first.run.mode, 'replay');
  const again = await call({ replay });
  assert.equal(again.totals.spent, 0, 'a second replay still uses the first one');
  assert.equal(calls, 0);
  const live = await call({});
  assert.equal(live.run.mode, 'live');
  assert.equal(calls, 1);
  assert.equal(live.totals.enriched, 0);
});
