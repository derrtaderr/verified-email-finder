import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir, hostname } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { acquireLock } from '../src/lock.js';
import { main } from '../src/cli.js';

const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const live = () => JSON.stringify({ pid: process.pid, startedAt: '2026-01-01T00:00:00.000Z', host: hostname() }) + '\n';
async function run(out, cache, extra = []) {
  let err = '';
  const code = await main(['enrich', fx('leads.csv'), '--providers', 'leadmagic', '--verify', 'millionverifier', '--replay', fx('recordings'),
    '--out', out, '--cache', cache, '--max-cost', '1', ...extra], { env: {}, stdout: { write() {} }, stderr: { write: (s) => { err += s; } } });
  return { code, err };
}

// F4: a pid reused by another process after a reboot keeps a lock "alive" forever. The refusal must
// say how to recover, for the out-dir lock and the cache lock alike.
test('an in-use refusal names the lock file and says it can be deleted if no verified-email-finder run is active', async () => {
  const d = mkdtempSync(join(tmpdir(), 'wf-rec-'));
  mkdirSync(join(d, 'out'));
  writeFileSync(join(d, 'out', '.verified-email-finder-out.lock'), live());
  const o = await run(join(d, 'out'), join(d, 'cache.json'));
  assert.equal(o.code, 2);
  assert.match(o.err, /in use by another verified-email-finder run .*; if no verified-email-finder run is active \(a pid can be reused after a reboot\), delete .*out\/\.verified-email-finder-out\.lock/);
  writeFileSync(join(d, 'cache.json.lock'), live());
  const c = await run(join(d, 'out2'), join(d, 'cache.json'));
  assert.equal(c.code, 2);
  assert.match(c.err, /cache .* is in use .*; if no verified-email-finder run is active \(a pid can be reused after a reboot\), delete .*cache\.json\.lock/);
});
