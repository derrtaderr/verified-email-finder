import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runArgs } from './enrich-list-raw.js';

// An unset "$CRM" in a script must not quietly turn off the CRM check and buy.
const LIST = 'first_name,last_name,domain\nAda,Quill,acme.example\n';
const base = ['enrich', 'in.csv', '--providers', 'leadmagic', '--verify', 'millionverifier', '--max-cost', '1'];
test('an option with an empty value refuses', async () => {
  const r = await runArgs(LIST, [...base, '--crm', '']);
  assert.equal(r.code, 2);
  assert.match(r.err, /--crm needs a value/);
});
test('an option followed by another option refuses, so --out --dry-run is never a real run', async () => {
  const r = await runArgs(LIST, [...base, '--out', '--dry-run']);
  assert.equal(r.code, 2);
  assert.match(r.err, /--out needs a value/);
});
