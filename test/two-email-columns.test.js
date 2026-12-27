import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichList as enrich } from './enrich-list.js';

test('two email columns get one warning that says both are read, never that one is ignored', async () => {
  const r = await enrich('First Name,Last Name,Domain,Email,Work Email\nAda,Quill,acme.example,,ada.old@acme.example\n');
  assert.match(r.err, /also reading Work Email/);
  assert.doesNotMatch(r.err, /ignoring "Work Email"/);
});
