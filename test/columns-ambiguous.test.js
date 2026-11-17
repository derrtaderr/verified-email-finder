import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

// F3: the run names the column it read as email, warns when another column also holds addresses
// (mapped or not, such as Contact Email), and an address in any of them counts as existing.
// Two columns matching one input (First Name and first_name) are named, never chosen silently.
const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));

async function enrich(csvText, extra = []) {
  const d = mkdtempSync(join(tmpdir(), 'wf-amb-'));
  writeFileSync(join(d, 'in.csv'), csvText);
  let out = '';
  let err = '';
  const code = await main(['enrich', join(d, 'in.csv'), '--providers', 'leadmagic', '--verify', 'millionverifier', '--replay', fx('recordings'),
    '--out', d, '--cache', join(d, 'cache.json'), '--max-cost', '1', ...extra], { env: {}, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err, ledger: () => JSON.parse(readFileSync(join(d, 'ledger.json'), 'utf8')) };
}

test('Email blank and Work Email filled: the person is not bought, and both columns are named', async () => {
  const r = await enrich('First Name,Last Name,Company Domain,Email,Work Email\nAda,Quill,acme.example,,ada.old@acme.example\n');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.ledger().totals.alreadyHadEmail, 1);
  assert.equal(r.ledger().totals.spent, 0);
  assert.match(r.out, /^ {2}email column {4}Email; also holding addresses: Work Email \(an address in any of them counts as existing\)$/m);
  assert.match(r.err, /warning: more than one column holds email addresses: using Email, also reading Work Email/);
});

test('an unmapped email-like column holding addresses (Contact Email) is read too', async () => {
  const r = await enrich('first_name,last_name,domain,Contact Email\nAda,Quill,acme.example,ada.old@acme.example\n');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.ledger().totals.alreadyHadEmail, 1);
  assert.match(r.out, /email column {4}none; also holding addresses: Contact Email/);
});

test('the dry run names the email column too', async () => {
  const r = await enrich('first_name,last_name,domain,Work Email\nAda,Quill,acme.example,\n', ['--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^ {2}email column {4}Work Email$/m);
});

test('First Name and first_name both present: the one used and the one ignored are named', async () => {
  const r = await enrich('first_name,last_name,domain,First Name\nAda,Quill,acme.example,Bo\n');
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, /warning: first_name matches more than one column: using "first_name" \(column 1\); ignoring "First Name" \(column 4\)/);
});

test('MCP names the email columns and carries the notice as a warning', async () => {
  const { createServer } = await import('../src/mcp.js');
  const { realpathSync } = await import('node:fs');
  const root = realpathSync(tmpdir());
  const d = mkdtempSync(join(root, 'wf-amb-'));
  writeFileSync(join(d, 'in.csv'), 'First Name,Last Name,Company Domain,Email,Work Email\nAda,Quill,acme.example,,ada.old@acme.example\n');
  const r = await createServer({ env: {}, root }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'enrich_csv', arguments: {
    path: join(d, 'in.csv'), providers: ['leadmagic'], verify: 'millionverifier', replay: fx('recordings'), outDir: d, cache: join(d, 'cache.json'), maxCost: 1 } } });
  const body = JSON.parse(r.result.content[0].text);
  assert.deepEqual(body.columns, { email: 'Email', alsoHoldingEmail: ['Work Email'] });
  assert.ok(body.warnings.some((w) => /also reading Work Email/.test(w)));
});
