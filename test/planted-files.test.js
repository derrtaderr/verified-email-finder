import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runArgs } from './enrich-list-raw.js';
import { fixturesIn } from './fixtures-in.js';

// An output folder can come from somebody else's archive. Nothing in it may move a write elsewhere.
const LIST = 'first_name,last_name,domain\nAda,Quill,acme.example\n';
function setup() {
  const parent = mkdtempSync(join(tmpdir(), 'vef-planted-'));
  const out = join(parent, 'out');
  const outside = join(parent, 'outside');
  mkdirSync(out);
  mkdirSync(outside);
  const go = () => runArgs(LIST, ['enrich', 'in.csv', '--providers', 'leadmagic', '--verify', 'millionverifier', '--max-cost', '1', '--replay', fixturesIn(parent)('recordings'), '--out', out, '--cache', join(parent, 'cache.json')]);
  return { out, outside, go };
}

test('links planted under the names of our temporary files do not redirect a write', async () => {
  const { out, outside, go } = setup();
  const mine = join(outside, 'mine.txt');
  writeFileSync(mine, 'keep me');
  for (const f of [`.verified-email-finder-probe-${process.pid}`, `ledger.json.${process.pid}.tmp`, `enriched.csv.${process.pid}.tmp`]) symlinkSync(mine, join(out, f));
  const r = await go();
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(mine, 'utf8'), 'keep me');
  assert.match(readFileSync(join(out, 'enriched.csv'), 'utf8'), /ada\.quill@acme\.example/);
});

test('a planted start time in an old run log cannot move the log out of the folder', async () => {
  const { out, outside, go } = setup();
  writeFileSync(join(out, 'ledger.attempts.jsonl'), '{"verified-email-finder":"attempts","version":1,"startedAt":"a/evil"}\n');
  symlinkSync(outside, join(out, 'ledger.attempts.a'));
  const r = await go();
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(readdirSync(out).filter((f) => /^ledger\.attempts\.\d{4}-.*\.jsonl$/.test(f)).length, 1);
  assert.ok(existsSync(join(out, 'ledger.json')));
});
