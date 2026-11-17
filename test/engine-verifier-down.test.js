import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { summarize } from '../src/run.js';
import { finder, verifier, person } from './helpers.js';

// F2: a verifier outage is not a verdict. The row reads verifier-unavailable with its own advice,
// and the finder's answer is not counted as wasted on a rejection the verifier never made.
const down = () => Object.assign(new Error('millionverifier: HTTP 500 internal'), { status: 500 });

test('finder hits, verifier errors: reason verifier-unavailable, nothing counted as wasted', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'ada@acme.example': down() });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a], verifier: v, maxCost: 1 });
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['verifier-unavailable']);
  assert.equal(r.ledger.totals.spent, 0.01, 'the finder answer was bought');
  assert.equal(r.ledger.totals.wasted, 0);
  assert.equal(r.ledger.byAdapter.a.wasted, 0);
});

test('one address rejected, another unjudged because the verifier errored: still verifier-unavailable', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': 'guess@acme.example' });
  const b = finder('b', 0.02, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'guess@acme.example': 'invalid', 'ada@acme.example': down() });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v, maxCost: 1 });
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['verifier-unavailable']);
  assert.equal(r.ledger.totals.wasted, 0.012, 'only the judged rejection is wasted');
});

test('the summary counts verifier-unavailable rows with their own recovery', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'ada@acme.example': down() });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a], verifier: v, maxCost: 1, mode: 'replay' });
  const text = summarize({ mode: 'replay', dryRun: false, maxCost: 1 }, r, { ledger: 'ledger.json' });
  assert.match(text, /verifier unavailable 1 \(the verifier errored, so these addresses were never judged; re-run later to verify them from the cache\)/);
});
