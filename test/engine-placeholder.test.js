import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { finder, verifier, crm, person } from './helpers.js';

// N4: a placeholder in the email cell is not an email. The row is enriched like a blank one.
const PLACEHOLDERS = ['N/A', 'n/a', '-', '—', 'null', 'NULL', 'none', 'TBD', 'unknown', '  ', '#N/A'];

test('an email cell with no @ is a placeholder: the row is enriched, not skipped', async () => {
  const rows = PLACEHOLDERS.map((email) => ({ ...person('Ada', 'Quill'), email }));
  const f = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.001, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows, finders: [f], verifier: v, maxCost: 1 });
  assert.equal(r.ledger.totals.alreadyHadEmail, 0);
  assert.equal(r.enriched.length, PLACEHOLDERS.length);
  assert.equal(f.calls.length, 1, 'bought once, the rest from the cache');
});

test('the CRM is never asked about a placeholder as if it were an address', async () => {
  const c = crm('c', {});
  const f = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.001, { 'ada@acme.example': 'valid' });
  await runWaterfall({ rows: [{ ...person('Ada', 'Quill'), email: 'N/A' }], finders: [f], verifier: v, crm: c, maxCost: 1 });
  assert.equal(c.calls[0].email, '');
});

test('a cell holding an address is still the user\'s and is skipped', async () => {
  const f = finder('a', 0.01, {});
  const r = await runWaterfall({ rows: [{ ...person('Ada', 'Quill'), email: ' ada.old@acme.example ' }], finders: [f], verifier: verifier('v', 0.001, {}), maxCost: 1 });
  assert.equal(r.ledger.totals.alreadyHadEmail, 1);
  assert.equal(f.calls.length, 0);
});
