import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichList as enrich } from './enrich-list.js';

test('people who already had an email get their own file, not the unresolved one', async () => {
  const r = await enrich('First Name,Last Name,Domain,Email\nAda,Quill,acme.example,ada.old@acme.example\n');
  assert.deepEqual(r.csv('already-had-email.csv'), [{ 'First Name': 'Ada', 'Last Name': 'Quill', Domain: 'acme.example', Email: 'ada.old@acme.example' }]);
  assert.deepEqual(r.csv('unresolved.csv'), []);
  assert.equal(r.ledger().totals.unresolved, 0);
  assert.equal(r.ledger().totals.alreadyHadEmail, 1);
  assert.match(r.out, /already had an email 1 .*already-had-email\.csv/);
});
