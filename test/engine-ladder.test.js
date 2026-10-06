import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { finder, verifier, person } from './helpers.js';

test('ladder runs cheapest first and stops at the first verified address', async () => {
  const pricey = finder('pricey', 0.05, { 'Ada Quill': 'ada@acme.example' });
  const cheap = finder('cheap', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [pricey, cheap], verifier: v });
  assert.equal(cheap.calls.length, 1);
  assert.equal(pricey.calls.length, 0);
  assert.equal(r.enriched.length, 1);
  assert.equal(r.enriched[0].email, 'ada@acme.example');
  assert.equal(r.enriched[0].email_source, 'cheap');
  assert.equal(r.enriched[0].email_status, 'valid');
  assert.equal(r.ledger.totals.spent, 0.012);
});

test('an address the verifier does not call valid is never written; the ladder moves on', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': 'guess@acme.example' });
  const b = finder('b', 0.02, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'guess@acme.example': 'catch-all', 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v });
  assert.deepEqual(r.enriched.map((x) => x.email), ['ada@acme.example']);
  assert.equal(r.ledger.totals.wasted, 0.012);
  assert.equal(r.ledger.byAdapter.a.wasted, 0.01);
});

test('every non-valid verdict rejects: catch-all, risky, unknown, invalid', async () => {
  for (const status of ['catch-all', 'risky', 'unknown', 'invalid']) {
    const a = finder('a', 0.01, { 'Ada Quill': 'x@acme.example' });
    const v = verifier('v', 0.002, { 'x@acme.example': status });
    const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a], verifier: v });
    assert.equal(r.enriched.length, 0, status);
    assert.equal(r.unresolved.length, 1, status);
    assert.equal(r.unresolved[0].reason, 'no-verified-address', status);
  }
});

test('a finder outage is a ledger line and the ladder continues', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': new Error('HTTP 503') });
  const b = finder('b', 0.02, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v });
  const line = r.ledger.attempts.find((x) => x.adapter === 'a');
  assert.equal(line.outcome, 'error');
  assert.match(line.error, /503/);
  assert.equal(line.cost, 0);
  assert.equal(r.ledger.totals.errors, 1);
  assert.equal(r.enriched.length, 1);
});

test('a verifier outage rejects the address; nothing unverified is written', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'ada@acme.example': new Error('ETIMEDOUT') });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a], verifier: v });
  assert.equal(r.enriched.length, 0);
  assert.equal(r.ledger.attempts.find((x) => x.kind === 'verifier').outcome, 'error');
});

test('a miss on a bills-on-hit finder costs nothing; on a bills-per-call finder it costs the price', async () => {
  const a = finder('a', 0.01, {});
  const b = finder('b', 0.02, {}, { billsOn: 'call' });
  const v = verifier('v', 0.002, {});
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v });
  assert.equal(r.ledger.totals.spent, 0.02);
  assert.equal(v.calls.length, 0);
  assert.deepEqual(r.ledger.attempts.map((x) => x.outcome), ['miss', 'miss']);
});

test('a row missing first, last or domain is unresolved without any call', async () => {
  const a = finder('a', 0.01, {});
  const r = await runWaterfall({ rows: [{ first_name: 'Ada', last_name: '', domain: 'acme.example' }], finders: [a], verifier: verifier('v', 0.002, {}) });
  assert.equal(a.calls.length, 0);
  assert.equal(r.unresolved[0].reason, 'missing-input');
});

test('ledger lines carry row number (1-based data row), kind and cached flag', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a], verifier: v });
  assert.deepEqual(r.ledger.attempts[0], { row: 1, adapter: 'a', kind: 'finder', outcome: 'hit', email: 'ada@acme.example', cost: 0.01, cached: false, error: null });
  assert.equal(r.ledger.attempts[1].outcome, 'valid');
  assert.equal(r.ledger.version, 1);
  assert.equal(r.ledger.totals.rows, 1);
  assert.equal(r.ledger.totals.enriched, 1);
});
