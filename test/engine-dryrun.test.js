import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { openCache } from '../src/cache.js';
import { finder, verifier, crm, person } from './helpers.js';

const rows = [person('Ada', 'Quill'), person('Bo', 'Reed'), person('Cy', 'Vale')];

test('dry run makes no paid calls and projects best and worst spend', async () => {
  const a = finder('a', 0.01, {});
  const b = finder('b', 0.03, {});
  const v = verifier('v', 0.002, {});
  const r = await runWaterfall({ rows, finders: [b, a], verifier: v, dryRun: true, maxCost: 0.05 });
  assert.equal(a.calls.length + b.calls.length + v.calls.length, 0);
  assert.equal(r.ledger.totals.spent, 0);
  assert.equal(r.ledger.run.dryRun, true);
  assert.deepEqual(r.ledger.projection, {
    rowsNeedingSpend: 3,
    best: 0.036, // 3 x (0.01 + 0.002)
    worst: 0.132, // 3 x (0.01 + 0.002 + 0.03 + 0.002)
    maxCost: 0.05,
    ceilingBinds: 'maybe',
  });
  assert.equal(r.enriched.length, 0);
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['dry-run', 'dry-run', 'dry-run']);
});

test('dry run still suppresses against the CRM and uses the cache, both free', async () => {
  const cache = openCache(null);
  cache.set('finder:a:ada|quill|acme.example', { email: 'ada@acme.example' });
  cache.set('verify:v:ada@acme.example', { status: 'valid' });
  const r = await runWaterfall({
    rows, finders: [finder('a', 0.01, {})], verifier: verifier('v', 0.002, {}),
    crm: crm('c', { 'Bo Reed': 'hs-2' }), cache, dryRun: true,
  });
  assert.deepEqual(r.enriched.map((x) => x.first_name), ['Ada']);
  assert.deepEqual(r.skipped.map((x) => x.first_name), ['Bo']);
  assert.equal(r.ledger.projection.rowsNeedingSpend, 1);
  assert.equal(r.ledger.projection.best, 0.012);
  assert.equal(r.ledger.projection.ceilingBinds, 'no-ceiling');
});

test('ceilingBinds is yes when even the best case crosses it', async () => {
  const r = await runWaterfall({ rows, finders: [finder('a', 0.01, {})], verifier: verifier('v', 0.002, {}), dryRun: true, maxCost: 0.02 });
  assert.equal(r.ledger.projection.ceilingBinds, 'yes');
});

test('dry run counts a duplicate person once, as the real run would (it would hit the cache)', async () => {
  const r = await runWaterfall({ rows: [person('Ada', 'Quill'), person('ada', 'QUILL')], finders: [finder('a', 0.01, {})], verifier: verifier('v', 0.002, {}), dryRun: true });
  assert.equal(r.ledger.projection.rowsNeedingSpend, 1);
  assert.equal(r.ledger.projection.best, 0.012);
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['dry-run', 'dry-run-duplicate']);
});
