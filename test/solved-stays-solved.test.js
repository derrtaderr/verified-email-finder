import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { openCache } from '../src/cache.js';
import { finder, verifier, person } from './helpers.js';

// A person whose verified address is already paid for costs $0, whichever finder found it.
const rows = [person('Ada', 'Quill')];
const v = () => verifier('v', 0.001, { 'ada@acme.example': 'valid', 'a.quill@acme.example': 'valid', 'bad@acme.example': 'invalid' });
const down = (name, price) => ({ ...finder(name, price, {}), find: async () => { throw Object.assign(new Error('down'), { status: 500 }); } });

test('a cheaper finder that recovers does not buy a person a later finder already solved', async () => {
  const cache = openCache(null);
  const b = () => finder('b', 0.03, { 'Ada Quill': 'ada@acme.example' });
  await runWaterfall({ rows, finders: [down('a', 0.01), b()], verifier: v(), cache, maxCost: 1 });
  const a = finder('a', 0.01, { 'Ada Quill': 'a.quill@acme.example' });
  const r = await runWaterfall({ rows, finders: [a, b()], verifier: v(), cache, maxCost: 1 });
  assert.equal(a.calls.length, 0);
  assert.equal(r.ledger.totals.spent, 0);
  assert.equal(r.enriched[0].email, 'ada@acme.example');
  assert.equal(r.enriched[0].email_source, 'b');
  const dry = await runWaterfall({ rows, finders: [a, b()], verifier: v(), cache, maxCost: 1, dryRun: true });
  assert.equal(dry.ledger.projection.rowsNeedingSpend, 0);
});

test('a cached address the verifier rejected is not a solved person: the cheaper finder is asked', async () => {
  const cache = openCache(null);
  const b = () => finder('b', 0.03, { 'Ada Quill': 'bad@acme.example' });
  await runWaterfall({ rows, finders: [down('a', 0.01), b()], verifier: v(), cache, maxCost: 1 });
  const a = finder('a', 0.01, { 'Ada Quill': 'a.quill@acme.example' });
  const r = await runWaterfall({ rows, finders: [a, b()], verifier: v(), cache, maxCost: 1 });
  assert.equal(r.enriched[0].email, 'a.quill@acme.example');
});

test('an address paid for but never judged is verified first, and cheaper finders are still asked if it is rejected', async () => {
  for (const [bought, final, aCalls] of [['ada@acme.example', 'ada@acme.example', 0], ['bad@acme.example', 'a.quill@acme.example', 1]]) {
    const cache = openCache(null);
    const b = () => finder('b', 0.03, { 'Ada Quill': bought });
    const out = { ...v(), verify: async () => { throw Object.assign(new Error('down'), { status: 500 }); } };
    const first = await runWaterfall({ rows, finders: [down('a', 0.01), b()], verifier: out, cache, maxCost: 1 });
    assert.equal(first.unresolved[0].reason, 'verifier-unavailable');
    const a = finder('a', 0.01, { 'Ada Quill': 'a.quill@acme.example' });
    const b2 = b();
    const r = await runWaterfall({ rows, finders: [a, b2], verifier: v(), cache, maxCost: 1 });
    assert.equal(r.enriched[0].email, final);
    assert.equal(a.calls.length, aCalls);
    assert.equal(b2.calls.length, 0);
  }
});
