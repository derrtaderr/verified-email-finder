import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir, hostname } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

// N1: after a crash leaves a stale lock, runs that start together must produce exactly one holder.
const lockUrl = pathToFileURL(fileURLToPath(new URL('../src/lock.js', import.meta.url))).href;
const CHILD = `
const { acquireLock } = await import(process.argv[1]);
const [cache, startAt] = [process.argv[2], Number(process.argv[3])];
while (Date.now() < startAt) {}
try { const release = acquireLock(cache); process.stdout.write('HELD'); setTimeout(() => { release(); }, 200); }
catch (e) { process.stdout.write(e.constructor.name === 'LockBusy' ? 'BUSY' : 'ERR ' + e.message); }
`;
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

function racer(cache, startAt) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD, lockUrl, cache, String(startAt)]);
  let out = '';
  child.stdout.on('data', (b) => { out += b; });
  child.stderr.on('data', (b) => { out += b; });
  return new Promise((res) => child.on('exit', () => res(out)));
}

test('a stale lock broken by racing runs yields exactly one holder, every trial', async () => {
  const TRIALS = 60;
  const RACERS = 6;
  const BATCH = 10;
  const bad = [];
  for (let b = 0; b < TRIALS / BATCH; b++) {
    const startAt = Date.now() + 600;
    const trials = Array.from({ length: BATCH }, () => {
      const d = mkdtempSync(join(tmpdir(), 'wf-race-'));
      const cache = join(d, 'cache.json');
      writeFileSync(`${cache}.lock`, JSON.stringify({ pid: deadPid(), startedAt: '2026-01-01T00:00:00.000Z', host: hostname() }) + '\n');
      return Promise.all(Array.from({ length: RACERS }, () => racer(cache, startAt)));
    });
    for (const outs of await Promise.all(trials)) {
      const held = outs.filter((o) => o === 'HELD').length;
      if (held !== 1 || outs.some((o) => o !== 'HELD' && o !== 'BUSY')) bad.push(outs);
    }
  }
  assert.deepEqual(bad, [], `${bad.length} of ${TRIALS} trials did not have exactly one holder`);
});

test('a break file left by a crash mid-break refuses with its path instead of guessing', async () => {
  const { acquireLock } = await import(lockUrl);
  const d = mkdtempSync(join(tmpdir(), 'wf-race-'));
  const cache = join(d, 'cache.json');
  const stale = JSON.stringify({ pid: deadPid(), startedAt: '2026-01-01T00:00:00.000Z', host: hostname() }) + '\n';
  writeFileSync(`${cache}.lock`, stale);
  writeFileSync(`${cache}.lock.break`, stale);
  assert.throws(() => acquireLock(cache), /cache\.json\.lock\.break was left by a crashed run \(pid \d+\); if no verified-email-finder run is active, delete it/);
});
