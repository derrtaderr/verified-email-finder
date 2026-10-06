import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { finder, verifier, crm, person } from './helpers.js';

const setup = (present) => ({
  f: finder('a', 0.01, { 'Ada Quill': 'ada@acme.example', 'Bo Reed': 'bo@acme.example' }),
  v: verifier('v', 0.002, { 'ada@acme.example': 'valid', 'bo@acme.example': 'valid' }),
  c: crm('c', present),
});

test('a person already in the CRM is skipped before any paid call', async () => {
  const { f, v, c } = setup({ 'Ada Quill': 'hs-101' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill'), person('Bo', 'Reed')], finders: [f], verifier: v, crm: c });
  assert.deepEqual(f.calls.map((p) => p.first_name), ['Bo']);
  assert.equal(r.skipped.length, 1);
  assert.equal(r.skipped[0].crm_id, 'hs-101');
  assert.equal(r.ledger.totals.suppressed, 1);
  assert.equal(r.ledger.attempts[0].kind, 'crm');
  assert.equal(r.ledger.attempts[0].outcome, 'present');
  assert.equal(r.ledger.attempts[0].cost, 0);
  assert.deepEqual(r.enriched.map((x) => x.first_name), ['Bo']);
});

test('the CRM check runs before the first finder for every row', async () => {
  const { f, v, c } = setup({});
  const r = await runWaterfall({ rows: [person('Bo', 'Reed')], finders: [f], verifier: v, crm: c });
  assert.deepEqual(r.ledger.attempts.map((x) => x.kind), ['crm', 'finder', 'verifier']);
  assert.equal(r.ledger.attempts[0].outcome, 'absent');
});

test('a failed CRM check blocks spend on that row (no proof it is new)', async () => {
  const { f, v, c } = setup({ 'Ada Quill': new Error('HTTP 502') });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [f], verifier: v, crm: c });
  assert.equal(f.calls.length, 0);
  assert.equal(r.unresolved[0].reason, 'crm-unavailable');
  assert.equal(r.ledger.attempts[0].outcome, 'error');
});

test('without a CRM the ledger says suppression is off', async () => {
  const { f, v } = setup({});
  const r = await runWaterfall({ rows: [person('Bo', 'Reed')], finders: [f], verifier: v });
  assert.equal(r.ledger.run.crm, null);
  assert.equal(r.ledger.run.suppression, 'off');
});
