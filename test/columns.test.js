import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));

async function enrich(csvText, extra = []) {
  const d = mkdtempSync(join(tmpdir(), 'wf-cols-'));
  writeFileSync(join(d, 'in.csv'), csvText);
  let err = '';
  const code = await main(['enrich', join(d, 'in.csv'), '--providers', 'leadmagic', '--verify', 'millionverifier', '--replay', fx('recordings'),
    '--out', d, '--cache', join(d, 'cache.json'), '--max-cost', '1', ...extra], { env: {}, stdout: { write() {} }, stderr: { write: (s) => { err += s; } } });
  return { code, err, read: (f) => readFileSync(join(d, f), 'utf8') };
}

test('a quoted header with a comma is one column and passes through', async () => {
  const r = await enrich('first_name,last_name,domain,"notes, misc"\nAda,Quill,acme.example,"met at x, y"\n');
  assert.equal(r.code, 0, r.err);
  const lines = r.read('enriched.csv').split('\n');
  assert.equal(lines[0], 'first_name,last_name,domain,"notes, misc",email,email_source,email_verifier,email_status');
  assert.equal(lines[1], 'Ada,Quill,acme.example,"met at x, y",ada.quill@acme.example,leadmagic,millionverifier,valid');
});

test('user columns pass through unchanged, including ones that start with "email"; header case is kept', async () => {
  const r = await enrich('First_Name,Last_Name,Domain,Email Opt Out,email_notes,Title\nAda,Quill,acme.example,yes,keep me,VP\n');
  assert.equal(r.code, 0, r.err);
  const lines = r.read('enriched.csv').split('\n');
  assert.equal(lines[0], 'First_Name,Last_Name,Domain,Email Opt Out,email_notes,Title,email,email_source,email_verifier,email_status');
  assert.equal(lines[1], 'Ada,Quill,acme.example,yes,keep me,VP,ada.quill@acme.example,leadmagic,millionverifier,valid');
});

test('an existing email column is the one column replaced in place', async () => {
  const r = await enrich('first_name,last_name,domain,Email,Title\nAda,Quill,acme.example,,VP\n');
  assert.equal(r.code, 0, r.err);
  const lines = r.read('enriched.csv').split('\n');
  assert.equal(lines[0], 'first_name,last_name,domain,Email,Title,email_source,email_verifier,email_status');
  assert.equal(lines[1], 'Ada,Quill,acme.example,ada.quill@acme.example,VP,leadmagic,millionverifier,valid');
});

test('skipped and unresolved files keep the user header too', async () => {
  const r = await enrich('First_Name,Last_Name,Domain,Email Opt Out\nBo,Reed,acme.example,no\n');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.read('unresolved.csv'), 'First_Name,Last_Name,Domain,Email Opt Out,reason\nBo,Reed,acme.example,no,no-verified-address\n');
});

test('a row that already has an email is skipped by default: no CRM call, no spend, a ledger line', async () => {
  const r = await enrich('first_name,last_name,domain,Email\nAda,Quill,acme.example,ada.old@acme.example\nBo,Reed,acme.example,\n');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.read('enriched.csv').split('\n').length, 2, 'header only: Ada was not re-bought');
  assert.match(r.read('unresolved.csv'), /Ada,Quill,acme.example,ada.old@acme.example,already-has-email/);
  const ledger = JSON.parse(r.read('ledger.json'));
  const ada = ledger.attempts.filter((a) => a.row === 1);
  assert.deepEqual(ada.map((a) => [a.kind, a.outcome, a.reason]), [['row', 'skipped', 'already-has-email']]);
  assert.equal(ledger.totals.alreadyHadEmail, 1);
});

test('--refind looks again and overwrites the email only with a verified one', async () => {
  const r = await enrich('first_name,last_name,domain,Email\nAda,Quill,acme.example,ada.old@acme.example\n', ['--refind']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.read('enriched.csv'), /Ada,Quill,acme.example,ada.quill@acme.example,leadmagic/);
});

// NI-6: common export header variants map; a refusal lists the columns found and the names accepted.
test('header variants map: First Name, Last Name, Company Domain, Work Email; the mapped email column is filled', async () => {
  const r = await enrich('First Name,Last Name,Company Domain,Work Email,Email Opt Out\nAda,Quill,acme.example,,no\n');
  assert.equal(r.code, 0, r.err);
  const lines = r.read('enriched.csv').split('\n');
  assert.equal(lines[0], 'First Name,Last Name,Company Domain,Work Email,Email Opt Out,email_source,email_verifier,email_status');
  assert.equal(lines[1], 'Ada,Quill,acme.example,ada.quill@acme.example,no,leadmagic,millionverifier,valid');
});

test('a website column with a full URL is accepted as the domain', async () => {
  const r = await enrich('firstname,lastname,Company Website\nAda,Quill,https://www.acme.example/about\n');
  assert.equal(r.code, 0, r.err);
  assert.match(r.read('enriched.csv'), /ada\.quill@acme\.example/);
});

test('an unmappable header refuses, listing the columns found and the names each needed column accepts', async () => {
  const r = await enrich('Full Name,Company Name,LinkedIn Profile\nAda Quill,Acme,x\n');
  assert.equal(r.code, 2);
  assert.match(r.err, /missing column\(s\): first_name, last_name, domain/);
  assert.match(r.err, /columns found: Full Name, Company Name, LinkedIn Profile/);
  assert.match(r.err, /first_name accepts: first_name, First Name, firstname/);
  assert.match(r.err, /domain accepts: domain, Company Domain, Website/);
});
