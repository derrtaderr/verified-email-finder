import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runArgs } from './enrich-list-raw.js';
import { enrichList } from './enrich-list.js';

const args = ['enrich', 'in.csv', '--providers', 'leadmagic', '--verify', 'millionverifier', '--dry-run', '--replay', new URL('./fixtures/recordings', import.meta.url).pathname];
const H = 'first_name,last_name,domain';

test('a cell past the last column refuses and names the line, so nothing is dropped', async () => {
  const r = await runArgs(`${H}\nAda,Quill,acme.example\nBo,Reed,acme.example,VIP note\n`, args);
  assert.equal(r.code, 2);
  assert.match(r.err, /line 3 has 4 cells but the header has 3 .*comma/);
});

test('empty cells past the last column are fine', async () => {
  const r = await enrichList(`${H}\nAda,Quill,acme.example,,\n`);
  assert.equal(r.code, 0, r.err);
});

test('a quote in the middle of a cell is a character, not the start of a quoted cell', async () => {
  const r = await enrichList(`${H},notes\nAda,Quill,acme.example,6" pipe\nBo,Reed,acme.example,8" pipe\n`);
  assert.equal(r.ledger().totals.rows, 2);
  assert.equal(r.csv('enriched.csv')[0].notes, '6" pipe');
});

test('a quoted cell that never closes refuses and names the line', async () => {
  const r = await runArgs(`${H}\nAda,Quill,acme.example\n"Bo,Reed,acme.example\nCy,Vale,acme.example\n`, args);
  assert.equal(r.code, 2);
  assert.match(r.err, /the quote opened on line 3 is never closed/);
});

for (const [why, row] of [['a placeholder domain', 'Ada,Quill,N/A'], ['a domain that is only https://', 'Ada,Quill,https://'], ['a dash for a name', '-,Quill,acme.example'], ['N/A for a last name', 'Ada,N/A,acme.example'], ['a company name in the domain column', 'Ada,Quill,Acme']]) {
  test(`${why} is missing input: nothing is bought`, async () => {
    const r = await enrichList(`${H}\n${row}\n`);
    assert.equal(r.csv('unresolved.csv')[0].reason, 'missing-input');
    assert.equal(r.ledger().attempts.length, 0);
  });
}

test('real names and domains outside plain English still count', async () => {
  const { hasInputs } = await import('../src/engine.js');
  for (const [f, l, d] of [['Žofie', 'Nováková', 'firma.cz'], ['伟', '王', 'https://www.example.co.uk/about'], ['Al', 'O’Neil', 'münchen.example']]) assert.ok(hasInputs({ first_name: f, last_name: l, domain: d }), f);
});
