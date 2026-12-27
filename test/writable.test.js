import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'wf-w-'));
const asRoot = process.getuid?.() === 0;

async function run(out, cache, extra = []) {
  let err = '';
  const code = await main(['enrich', fx('leads.csv'), '--providers', 'leadmagic', '--verify', 'millionverifier', '--replay', fx('recordings'),
    '--out', out, '--cache', cache, '--max-cost', '1', ...extra], { env: {}, stdout: { write() {} }, stderr: { write: (s) => { err += s; } } });
  return { code, err };
}

test('--out pointing at an existing file refuses before any spend', async () => {
  const d = tmp();
  writeFileSync(join(d, 'taken'), 'x');
  const r = await run(join(d, 'taken'), join(d, 'cache.json'));
  assert.equal(r.code, 2);
  assert.match(r.err, /--out .*taken is a file, not a directory/);
  assert.ok(!existsSync(join(d, 'cache.json')), 'nothing was bought, so nothing was cached');
});

test('a read-only output directory refuses before any spend', { skip: asRoot }, async () => {
  const d = tmp();
  const ro = join(d, 'ro');
  mkdirSync(ro);
  chmodSync(ro, 0o555);
  try {
    const r = await run(ro, join(d, 'cache.json'));
    assert.equal(r.code, 2);
    assert.match(r.err, /--out .*ro is not writable/);
    assert.ok(!existsSync(join(d, 'cache.json')));
  } finally { chmodSync(ro, 0o755); }
});

test('a read-only cache location refuses before any spend', { skip: asRoot }, async () => {
  const d = tmp();
  const ro = join(d, 'ro');
  mkdirSync(ro);
  chmodSync(ro, 0o555);
  try {
    const r = await run(join(d, 'out'), join(ro, 'cache.json'));
    assert.equal(r.code, 2);
    assert.match(r.err, /--cache .*cache.json is not writable/);
    assert.ok(!existsSync(join(d, 'out', 'ledger.json')));
  } finally { chmodSync(ro, 0o755); }
});

test('an unrelated ledger.json in --out is never overwritten without --overwrite', async () => {
  const d = tmp();
  writeFileSync(join(d, 'ledger.json'), '{"mine": true}\n');
  const r = await run(d, join(d, 'cache.json'));
  assert.equal(r.code, 2);
  assert.match(r.err, /--out .* holds ledger.json not written by verified-email-finder; pass --overwrite to replace/);
  assert.equal(readFileSync(join(d, 'ledger.json'), 'utf8'), '{"mine": true}\n');
  assert.equal((await run(d, join(d, 'cache.json'), ['--overwrite'])).code, 0);
});

test('a stray enriched.csv with no verified-email-finder ledger beside it is protected too', async () => {
  const d = tmp();
  writeFileSync(join(d, 'enriched.csv'), 'precious\n');
  const r = await run(d, join(d, 'cache.json'));
  assert.equal(r.code, 2);
  assert.match(r.err, /holds enriched.csv not written by verified-email-finder/);
});

test('re-running into a previous verified-email-finder output directory just works', async () => {
  const d = tmp();
  assert.equal((await run(d, join(d, 'cache.json'))).code, 0);
  const again = await run(d, join(d, 'cache.json'));
  assert.equal(again.code, 0, again.err);
  assert.equal(JSON.parse(readFileSync(join(d, 'ledger.json'), 'utf8'))['verified-email-finder'], 'ledger');
});
