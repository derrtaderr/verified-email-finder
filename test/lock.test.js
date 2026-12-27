import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'wf-lock-'));
const bin = join(root, 'bin/verified-email-finder.js');
const args = (out, cache) => [bin, 'enrich', join(root, 'examples/leads.csv'), '--providers', 'leadmagic,prospeo,hunter,apollo', '--verify', 'millionverifier',
  '--crm', 'hubspot', '--replay', join(root, 'examples/recordings'), '--out', out, '--cache', cache, '--max-cost', '1'];
const env = (delay) => ({ PATH: process.env.PATH, ...(delay ? { VERIFIED_EMAIL_FINDER_REPLAY_DELAY_MS: String(delay) } : {}) });

function start(out, cache, delay) {
  let err = '';
  const child = spawn(process.execPath, args(out, cache), { cwd: scratch, env: env(delay) });
  child.stderr.on('data', (b) => { err += b; });
  const done = new Promise((res) => child.on('exit', (code) => res({ code, err: () => err })));
  return { child, done };
}
const runSync = (out, cache) => spawnSync(process.execPath, args(out, cache), { cwd: scratch, env: env(0), encoding: 'utf8' });
async function waitForPaid(out) {
  const p = join(out, 'ledger.attempts.jsonl');
  for (let i = 0; i < 200; i++) {
    if (existsSync(p) && readFileSync(p, 'utf8').split('\n').some((l) => /"cost":0\.0[1-9]/.test(l))) return;
    await sleep(25);
  }
  throw new Error('never reached a paid call');
}
const ledgerOf = (out) => JSON.parse(readFileSync(join(out, 'ledger.json'), 'utf8'));

test('a second process on the same cache refuses at start, names the holder, and spends nothing', async () => {
  const d = mkdtempSync(join(scratch, 'a-'));
  const cache = join(d, 'cache.json');
  const a = start(join(d, 'outA'), cache, 100);
  await waitForPaid(join(d, 'outA'));
  const b = runSync(join(d, 'outB'), cache);
  assert.equal(b.status, 2, b.stderr);
  assert.match(b.stderr, /cache .*cache\.json is in use by another verified-email-finder run \(pid \d+, started 20\d\d-/);
  assert.ok(!existsSync(join(d, 'outB', 'ledger.json')), 'B spent nothing and wrote no ledger');
  assert.equal((await a.done).code, 0);
  assert.ok(!existsSync(`${cache}.lock`), 'the lock is released on exit');
  // After both: re-running the same list buys nothing.
  const again = runSync(join(d, 'outB'), cache);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(ledgerOf(join(d, 'outB')).totals.spent, 0);
});

test('two sequential processes on one cache: the second buys nothing (no lost answers)', () => {
  const d = mkdtempSync(join(scratch, 'b-'));
  const cache = join(d, 'cache.json');
  assert.equal(runSync(join(d, 'o1'), cache).status, 0);
  assert.equal(runSync(join(d, 'o2'), cache).status, 0);
  assert.ok(ledgerOf(join(d, 'o1')).totals.spent > 0);
  assert.equal(ledgerOf(join(d, 'o2')).totals.spent, 0);
});

test('a stale lock left by a killed process does not block the next run', async () => {
  const d = mkdtempSync(join(scratch, 'c-'));
  const cache = join(d, 'cache.json');
  const a = start(join(d, 'outA'), cache, 100);
  await waitForPaid(join(d, 'outA'));
  a.child.kill('SIGKILL');
  await a.done;
  assert.ok(existsSync(`${cache}.lock`), 'SIGKILL leaves the lock behind');
  const b = runSync(join(d, 'outB'), cache);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stderr, /removed a stale cache lock left by pid \d+/);
  assert.ok(!existsSync(`${cache}.lock`));
});

test('a lock whose pid is alive is honoured even if it is old; a garbage lock file refuses with its path', () => {
  const d = mkdtempSync(join(scratch, 'd-'));
  const cache = join(d, 'cache.json');
  writeFileSync(`${cache}.lock`, JSON.stringify({ pid: process.pid, startedAt: '2020-01-01T00:00:00.000Z', host: 'here' }));
  const b = runSync(join(d, 'o'), cache);
  assert.equal(b.status, 2);
  assert.match(b.stderr, /in use by another verified-email-finder run \(pid \d+/);
  writeFileSync(`${cache}.lock`, 'not json');
  const c = runSync(join(d, 'o'), cache);
  assert.equal(c.status, 2);
  assert.match(c.stderr, /cache lock .*cache\.json\.lock is unreadable; if no run is active, delete it/);
});
