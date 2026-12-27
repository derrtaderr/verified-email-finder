import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichList as enrich } from './enrich-list.js';

test("a filled column of the user's own is kept, and ours is written beside it", async () => {
  const r = await enrich('First Name,Last Name,Domain,email_status,Reason\nAda,Quill,acme.example,opted in,asked for a demo\nBo,Reed,acme.example,,met at an event\n');
  const [ada] = r.csv('enriched.csv');
  assert.equal(ada.email_status, 'opted in');
  assert.equal(ada.new_email_status, 'valid');
  const [bo] = r.csv('unresolved.csv');
  assert.equal(bo.Reason, 'met at an event');
  assert.equal(bo.new_reason, 'no-verified-address');
  assert.match(r.err, /your email_status column is kept; ours is written as new_email_status/);
});
