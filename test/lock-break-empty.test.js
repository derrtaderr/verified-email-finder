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

// F5: an empty break file (killed between create and write) gets the same delete advice.
test('an empty break file refuses with its path and the delete advice', () => {
  const d = mkdtempSync(join(tmpdir(), 'wf-rec-'));
  const cache = join(d, 'cache.json');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(`${cache}.lock`, JSON.stringify({ pid: dead, startedAt: '2026-01-01T00:00:00.000Z', host: hostname() }) + '\n');
  writeFileSync(`${cache}.lock.break`, '');
  assert.throws(() => acquireLock(cache), /cache\.json\.lock\.break .*; if no verified-email-finder run is active, delete it/);
});
