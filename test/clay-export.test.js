import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';
import { parseCsvTable } from '../src/csv.js';

// A Clay-shaped export (synthetic people, reserved .example domains): Clay's header names,
// placeholder emails, padded names, a duplicate, an all-outage person and a row lacking input.
const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));

test('a Clay export runs end to end on replay and every row lands in the right state', async () => {
  const d = mkdtempSync(join(tmpdir(), 'wf-clay-'));
  let out = '';
  let err = '';
  const code = await main(['enrich', fx('clay-export.csv'), '--providers', 'leadmagic,hunter', '--verify', 'millionverifier',
    '--replay', fx('recordings'), '--out', d, '--cache', join(d, 'cache.json'), '--max-cost', '1'],
  { env: {}, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  assert.equal(code, 0, err);
  const read = (f) => parseCsvTable(readFileSync(join(d, f), 'utf8'));
  const enriched = read('enriched.csv');
  assert.deepEqual(enriched.header, ['First Name', 'Last Name', 'Full Name', 'Job Title', 'Company Name', 'Company Domain', 'LinkedIn Profile', 'Email', 'email_source', 'email_verifier', 'email_status']);
  // The padded row and its clean duplicate both get the verified address, written into Clay's Email column.
  assert.deepEqual(enriched.records.map((r) => [r[0], r[7], r[8]]), [['  Ada ', 'ada.quill@acme.example', 'leadmagic'], ['Ada', 'ada.quill@acme.example', 'leadmagic']]);
  const unresolved = read('unresolved.csv');
  assert.deepEqual(unresolved.records.map((r) => [r[0], r[7], r.at(-1)]), [
    ['Bo', 'N/A', 'no-verified-address'],
    ['Cy', '-', 'finders-unavailable'],
    ['Eve', '', 'missing-input'],
  ]);
  assert.deepEqual(read('already-had-email.csv').records.map((r) => [r[0], r[7]]), [['Dee', 'dee.moss@acme.example']]);
  const ledger = JSON.parse(readFileSync(join(d, 'ledger.json'), 'utf8'));
  assert.equal(ledger.totals.rows, 6);
  assert.equal(ledger.totals.cacheHits >= 2, true, 'the duplicate Ada is served from the cache');
  assert.match(out, /finders unavailable 1/);
});
