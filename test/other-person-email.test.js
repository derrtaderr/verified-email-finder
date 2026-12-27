import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichList as enrich } from './enrich-list.js';

for (const col of ['Owner Email', 'Manager Email', 'Contact Owner Email', 'SDR Email', 'Created By Email', 'Company Email', 'Supervisor Email']) {
  test(`"${col}" is not the lead's own address: the lead is still looked up, and the run says so`, async () => {
    const r = await enrich(`First Name,Last Name,Domain,${col}\nAda,Quill,acme.example,rep@us.example\n`);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.ledger().totals.enriched, 1);
    assert.equal(r.csv('enriched.csv')[0][col], 'rep@us.example');
    assert.match(r.err, new RegExp(`not reading ${col}`));
  });
}
