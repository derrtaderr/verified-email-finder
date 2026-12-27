import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, execute } from '../src/run.js';

const fx = fileURLToPath(new URL('./fixtures/recordings', import.meta.url));
const opts = (d, csv, extra = {}) => ({ csv: join(d, csv), providers: 'leadmagic', verify: 'millionverifier', replay: fx, maxCost: '1', out: join(d, 'out'), cache: join(d, 'c.json'), ...extra });
const LIST = 'first_name,last_name,domain\nAda,Quill,acme.example\n';

test('a stopped re-run keeps the last good enriched.csv beside the new one', async () => {
  const d = mkdtempSync(join(tmpdir(), 'vef-keep-'));
  writeFileSync(join(d, 'in.csv'), LIST);
  await execute(prepare(opts(d, 'in.csv'), {}));
  const good = readFileSync(join(d, 'out/enriched.csv'), 'utf8');
  assert.match(good, /ada\.quill@acme\.example/);
  const again = await execute(prepare(opts(d, 'in.csv'), {}), { shouldStop: () => true });
  const kept = readdirSync(join(d, 'out')).filter((f) => /^enriched\..+\.csv$/.test(f));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(d, 'out', kept[0]), 'utf8'), good);
  assert.match(again.summary, /stopped early; the previous enriched\.csv is kept as .*enriched\..+\.csv/);
});

test('--refind on already-had-email.csv in the same folder never deletes that list', async () => {
  const d = mkdtempSync(join(tmpdir(), 'vef-keep-'));
  writeFileSync(join(d, 'in.csv'), 'first_name,last_name,domain,email\nAda,Quill,acme.example,ada.old@acme.example\n');
  await execute(prepare(opts(d, 'in.csv'), {}));
  assert.ok(existsSync(join(d, 'out/already-had-email.csv')));
  await execute(prepare(opts(d, 'out/already-had-email.csv', { refind: true }), {}));
  assert.match(readFileSync(join(d, 'out/already-had-email.csv'), 'utf8'), /ada\.old@acme\.example/);
});

test('the same list reached through a linked folder is not deleted either', async () => {
  const d = mkdtempSync(join(tmpdir(), 'vef-keep-'));
  writeFileSync(join(d, 'in.csv'), 'first_name,last_name,domain,email\nAda,Quill,acme.example,ada.old@acme.example\n');
  await execute(prepare(opts(d, 'in.csv'), {}));
  symlinkSync(join(d, 'out'), join(d, 'link'));
  await execute(prepare(opts(d, 'link/already-had-email.csv', { refind: true }), {}));
  assert.ok(existsSync(join(d, 'out/already-had-email.csv')));
});
