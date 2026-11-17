import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { summarize } from '../src/run.js';
import { finder, verifier, person } from './helpers.js';

// N6: a row where every finder errored is an outage, not a person with no address.
const down = () => Object.assign(new Error('HTTP 503 upstream unavailable'), { status: 503 });
const v = () => verifier('v', 0.001, { 'ada@acme.example': 'valid' });

test('every finder errored on a row: reason finders-unavailable, not no-verified-address', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': down() });
  const b = finder('b', 0.02, { 'Ada Quill': down() });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v(), maxCost: 1 });
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['finders-unavailable']);
  assert.equal(r.ledger.totals.spent, 0);
});

test('one finder errored and another answered with a miss: still no-verified-address', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': down() });
  const b = finder('b', 0.02, {});
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v(), maxCost: 1 });
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['no-verified-address']);
});

test('the summary names the all-outage rows with their own recovery', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': down(), 'Bo Reed': down() });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill'), person('Bo', 'Reed')], finders: [a], verifier: v(), maxCost: 1, mode: 'replay' });
  const text = summarize({ mode: 'replay', dryRun: false, maxCost: 1 }, r, { ledger: 'ledger.json' });
  assert.match(text, /finders unavailable 2 \(every finder errored; nothing was bought for these rows; re-run later to retry them\)/);
});
