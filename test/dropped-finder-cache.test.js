import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { openCache } from '../src/cache.js';
import { finder, verifier, person } from './helpers.js';

// A provider that is out of credits can still have answers you already paid for. They are used.
test('people already bought from a finder that drops out are not bought again elsewhere', async () => {
  const old = ['Ada', 'Bo', 'Cy'].map((f) => person(f, 'Quill'));
  const mail = Object.fromEntries(old.map((p) => [`${p.first_name} Quill`, `${p.first_name.toLowerCase()}@acme.example`]));
  const v = () => verifier('v', 0.001, Object.fromEntries(Object.values(mail).map((e) => [e, 'valid'])));
  const cache = openCache(null);
  const a = finder('a', 0.01, mail);
  await runWaterfall({ rows: old, finders: [a], verifier: v(), cache, maxCost: 1 });
  const broke = { ...a, find: async () => { throw Object.assign(new Error('no credits'), { status: 402 }); } };
  const b = finder('b', 0.03, {});
  const fresh = ['Di', 'Ed', 'Flo'].map((f) => person(f, 'Reed'));
  const r = await runWaterfall({ rows: [...fresh, ...old], finders: [broke, b], verifier: v(), cache, maxCost: 1 });
  assert.equal(r.ledger.run.dropped[0].reason, 'out of credits');
  assert.equal(r.enriched.length, 3);
  assert.equal(b.calls.length, 3); // only the new people
  assert.equal(r.ledger.totals.spent, 0);
});
