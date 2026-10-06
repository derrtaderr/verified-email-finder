import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { finder, verifier, crm, person } from './helpers.js';

const answers = { 'Ada Quill': 'ada@acme.example', 'Bo Reed': 'bo@acme.example', 'Cy Vale': 'cy@acme.example' };
const verdicts = { 'ada@acme.example': 'valid', 'bo@acme.example': 'valid', 'cy@acme.example': 'valid' };
const rows = [person('Ada', 'Quill'), person('Bo', 'Reed'), person('Cy', 'Vale')];

test('refuses the call that would cross the ceiling, before making it', async () => {
  const f = finder('a', 0.01, answers);
  const v = verifier('v', 0.01, verdicts);
  // Row 1 costs 0.02, row 2's finder brings it to 0.03, its verifier would make 0.04 > 0.035.
  const r = await runWaterfall({ rows, finders: [f], verifier: v, maxCost: 0.035 });
  assert.equal(r.ledger.totals.spent, 0.03);
  assert.ok(r.ledger.totals.spent <= 0.035);
  assert.equal(v.calls.length, 1);
  const refused = r.ledger.attempts.find((x) => x.outcome === 'refused-ceiling');
  assert.equal(refused.adapter, 'v');
  assert.equal(refused.row, 2);
  assert.equal(refused.cost, 0);
  assert.equal(r.ledger.run.capped, true);
});

test('after a refusal no further paid calls are made; later rows are unresolved with reason ceiling', async () => {
  const f = finder('a', 0.01, answers);
  const v = verifier('v', 0.01, verdicts);
  const r = await runWaterfall({ rows, finders: [f], verifier: v, maxCost: 0.035 });
  assert.equal(f.calls.length, 2);
  assert.deepEqual(r.enriched.map((x) => x.first_name), ['Ada']);
  assert.deepEqual(r.unresolved.map((x) => [x.first_name, x.reason]), [['Bo', 'ceiling'], ['Cy', 'ceiling']]);
  const row3 = r.ledger.attempts.filter((x) => x.row === 3);
  assert.deepEqual(row3.map((x) => [x.adapter, x.outcome, x.reason]), [['-', 'not-attempted', 'ceiling']]);
});

test('spending exactly the ceiling is allowed', async () => {
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [finder('a', 0.01, answers)], verifier: verifier('v', 0.01, verdicts), maxCost: 0.02 });
  assert.equal(r.enriched.length, 1);
  assert.equal(r.ledger.run.capped, false);
});

test('free work continues after the cap: cache hits and CRM suppression still resolve rows', async () => {
  const f = finder('a', 0.01, answers);
  const v = verifier('v', 0.01, verdicts);
  const c = crm('c', { 'Cy Vale': 'hs-9' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill'), person('Bo', 'Reed'), person('Ada', 'Quill'), person('Cy', 'Vale')], finders: [f], verifier: v, crm: c, maxCost: 0.025 });
  assert.equal(r.ledger.run.capped, true);
  assert.deepEqual(r.enriched.map((x) => x.first_name), ['Ada', 'Ada']);
  assert.deepEqual(r.skipped.map((x) => x.first_name), ['Cy']);
});

test('a ceiling of zero refuses the first paid call', async () => {
  const f = finder('a', 0.01, answers);
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [f], verifier: verifier('v', 0.01, verdicts), maxCost: 0 });
  assert.equal(f.calls.length, 0);
  assert.equal(r.ledger.totals.spent, 0);
});

test('fail closed: a NaN price refuses the call instead of comparing NaN', async () => {
  for (const maxCost of [1, undefined]) {
    const f = finder('a', NaN, answers);
    const r = await runWaterfall({ rows, finders: [f], verifier: verifier('v', 0.01, verdicts), maxCost });
    assert.equal(f.calls.length, 0, `maxCost=${maxCost}`);
    const line = r.ledger.attempts.find((x) => x.adapter === 'a');
    assert.equal(line.outcome, 'refused-ceiling');
    assert.match(line.error, /non-finite price/);
    assert.equal(r.ledger.totals.spent, 0);
    assert.equal(r.ledger.run.capped, true);
  }
});

test('fail closed: a string price is refused at the engine too', async () => {
  const v = verifier('v', '0.05', verdicts);
  const f = finder('a', 0.01, answers);
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [f], verifier: v, maxCost: 0.06 });
  assert.equal(v.calls.length, 0);
  assert.equal(r.enriched.length, 0);
  assert.equal(typeof r.ledger.totals.spent, 'number');
  assert.ok(r.ledger.totals.spent <= 0.06);
});
