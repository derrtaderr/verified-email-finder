import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runArgs } from './enrich-list-raw.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUTPUT = /^(ledger.*\.jsonl?|enriched.*\.csv|already-had-email\.csv|skipped-in-crm\.csv|unresolved\.csv)$/;

test('no run output is saved in the repo', (t) => {
  const r = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) return t.skip('not a git checkout');
  assert.deepEqual(r.stdout.split('\n').filter((f) => OUTPUT.test(f)), []);
});

test('the test helper writes in a temp folder, never where the tests are run from', async () => {
  const before = readdirSync(process.cwd());
  const r = await runArgs('first_name,last_name,domain\nAda,Quill,acme.example\n', ['enrich', 'in.csv', '--providers', 'leadmagic', '--verify', 'millionverifier', '--dry-run', '--replay', fileURLToPath(new URL('./fixtures/recordings', import.meta.url))]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(readdirSync(process.cwd()), before);
});
