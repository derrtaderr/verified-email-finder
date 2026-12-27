import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS, bindAdapter } from '../src/adapters/index.js';
import { runWaterfall } from '../src/engine.js';
import { openCache } from '../src/cache.js';
import { finder, verifier, person } from './helpers.js';

// A 200 in a shape we do not know is an outage: reading it as "no email" would be cached for good,
// and reading it as "not in the CRM" would buy people you already have.
const bound = (name, body) => bindAdapter(ADAPTERS[name], { key: 'k', transport: async () => ({ status: 200, body }) });
const P = person('Ada', 'Quill');
const REAL_MISS = { leadmagic: { email: null, status: null }, hunter: { data: { email: null } }, apollo: { person: { email: null } } };

for (const name of Object.keys(REAL_MISS)) {
  test(`${name}: a real "not found" is a miss; an unknown shape or a web page is an error`, async () => {
    assert.deepEqual(await bound(name, REAL_MISS[name]).find(P), { email: null });
    for (const odd of ['<html>', {}, null, { result: { email: 'a@acme.example' } }]) await assert.rejects(bound(name, odd).find(P), /unexpected answer/, JSON.stringify(odd));
  });
}

test('apollo: no person at all is a miss', async () => {
  assert.deepEqual(await bound('apollo', { person: null }).find(P), { email: null });
});

test('hubspot: an unknown shape is an error, so nobody is bought on it', async () => {
  const f = finder('f', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const r = await runWaterfall({ rows: [P], finders: [f], verifier: verifier('v', 0.001, {}), crm: bound('hubspot', '<html>'), maxCost: 1 });
  assert.equal(f.calls.length, 0);
  assert.equal(r.unresolved[0].reason, 'crm-unavailable');
  await assert.rejects(bound('hubspot', { results: null }).lookup(P), /unexpected answer/);
});

test('an unknown shape is not cached, so a later run asks again', async () => {
  const cache = openCache(null);
  const run = (body) => runWaterfall({ rows: [P], finders: [bound('leadmagic', body)], verifier: verifier('v', 0.001, { 'ada@acme.example': 'valid' }), cache, maxCost: 1 });
  assert.equal((await run({ data: {} })).unresolved[0].reason, 'finders-unavailable');
  assert.equal((await run({ email: 'ada@acme.example' })).enriched.length, 1);
});
