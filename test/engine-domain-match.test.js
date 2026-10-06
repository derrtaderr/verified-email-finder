import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { openCache } from '../src/cache.js';
import { finder, verifier, person } from './helpers.js';

const allValid = new Proxy({}, { get: () => 'valid' });

test('an address on another domain is rejected as domain-mismatch, wasted, and the ladder moves on', async () => {
  const a = finder('a', 0.01, { 'Ada Quill': 'ada@other.example' });
  const b = finder('b', 0.02, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, allValid);
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v, maxCost: 1 });
  assert.deepEqual(v.calls, ['ada@acme.example'], 'the mismatched address is never sent to the verifier');
  const line = r.ledger.attempts.find((x) => x.adapter === 'a');
  assert.equal(line.outcome, 'domain-mismatch');
  assert.equal(line.cost, 0.01);
  assert.equal(r.ledger.totals.wasted, 0.01);
  assert.equal(r.enriched[0].email, 'ada@acme.example');
});

test('a look-alike domain is a mismatch; a subdomain of the company domain matches', async () => {
  const look = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [finder('a', 0.01, { 'Ada Quill': 'ada@notacme.example' })], verifier: verifier('v', 0.002, allValid), maxCost: 1 });
  assert.equal(look.enriched.length, 0);
  assert.equal(look.unresolved[0].reason, 'no-verified-address');
  const sub = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [finder('a', 0.01, { 'Ada Quill': 'ada@eu.acme.example' })], verifier: verifier('v', 0.002, allValid), maxCost: 1 });
  assert.equal(sub.enriched[0].email, 'ada@eu.acme.example');
});

test('the company domain is compared normalized (www. row, bare address)', async () => {
  const r = await runWaterfall({ rows: [person('Ada', 'Quill', 'https://www.acme.example/')], finders: [finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' })], verifier: verifier('v', 0.002, allValid), maxCost: 1 });
  assert.equal(r.enriched.length, 1);
});

test('a cached mismatched answer is rejected again, at no cost', async () => {
  const cache = openCache(null);
  cache.set('finder:a:ada|quill|acme.example', { email: 'ada@other.example' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [finder('a', 0.01, {})], verifier: verifier('v', 0.002, allValid), cache, maxCost: 1 });
  assert.equal(r.enriched.length, 0);
  assert.deepEqual(r.ledger.attempts.map((x) => [x.outcome, x.cached, x.cost]), [['domain-mismatch', true, 0]]);
});

test('a finder answer that is not exactly one valid address is malformed-address: wasted, never verified, next rung', async () => {
  for (const bad of ['a@gmail.com, b@acme.example', 'x@evil.com@acme.example', 'ada @acme.example', '@acme.example', 'ada@acme', 'ada@acme..example', 'ada;b@acme.example', 'ada@-acme.example', '<ada@acme.example>']) {
    const a = finder('a', 0.01, { 'Ada Quill': bad });
    const b = finder('b', 0.02, { 'Ada Quill': 'ada@acme.example' });
    const v = verifier('v', 0.002, allValid);
    const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [a, b], verifier: v, maxCost: 1 });
    const line = r.ledger.attempts.find((x) => x.adapter === 'a');
    assert.equal(line.outcome, 'malformed-address', bad);
    assert.deepEqual(v.calls, ['ada@acme.example'], bad);
    assert.equal(r.ledger.byAdapter.a.wasted, 0.01, bad);
    assert.equal(r.enriched[0].email, 'ada@acme.example', bad);
  }
});

test('ordinary valid addresses are not flagged', async () => {
  for (const good of ['ada.quill@acme.example', 'ada+sales@eu.acme.example', "o'neil@acme.example"]) {
    const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [finder('a', 0.01, { 'Ada Quill': good })], verifier: verifier('v', 0.002, allValid), maxCost: 1 });
    assert.equal(r.enriched.length, 1, good);
  }
});
