import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { finder, verifier, crm, person } from './helpers.js';

// N5: names are trimmed once, before the provider call, the CRM check and the cache key alike.
test('a padded name reaches the provider and the CRM trimmed', async () => {
  const f = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const c = crm('c', {});
  const v = verifier('v', 0.001, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person('  Ada ', '\tQuill  ')], finders: [f], verifier: v, crm: c, maxCost: 1 });
  assert.deepEqual([f.calls[0].first_name, f.calls[0].last_name], ['Ada', 'Quill']);
  assert.deepEqual([c.calls[0].first_name, c.calls[0].last_name], ['Ada', 'Quill']);
  assert.equal(r.enriched.length, 1);
});

test('a padded cell never caches a miss that is then served to a clean row', async () => {
  const f = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.001, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person(' Ada ', 'Quill'), person('Ada', 'Quill')], finders: [f], verifier: v, maxCost: 1 });
  assert.equal(r.enriched.length, 2);
  assert.equal(f.calls.length, 1, 'the second row is a cache hit on a real answer');
});

test('the output keeps the user\'s cell as written', async () => {
  const f = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.001, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person(' Ada ', 'Quill')], finders: [f], verifier: v, maxCost: 1 });
  assert.equal(r.enriched[0].first_name, ' Ada ');
});
