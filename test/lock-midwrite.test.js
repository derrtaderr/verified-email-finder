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

// F6: a loser that reads a lock between its create and its write must hear "in use", never
// "unreadable, delete it".
test('a lock read between create and write is waited for, then reported in use', async () => {
  const d = mkdtempSync(join(tmpdir(), 'wf-rec-'));
  const cache = join(d, 'cache.json');
  const lock = `${cache}.lock`;
  const child = spawn(process.execPath, ['-e', `
    const fs = require('fs');
    fs.writeFileSync(${JSON.stringify(lock)}, '');
    setTimeout(() => {
      fs.writeFileSync(${JSON.stringify(lock)}, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), host: require('os').hostname() }) + '\\n');
      setTimeout(() => {}, 1500);
    }, 80);`]);
  while (!existsSync(lock)) await sleep(2);
  try {
    assert.throws(() => acquireLock(cache), /is in use by another verified-email-finder run/);
  } finally { child.kill(); }
});

test('a half-written journal in a live run\'s --out is reported as in use, never as foreign files', async () => {
  const d = mkdtempSync(join(tmpdir(), 'wf-rec-'));
  const out = join(d, 'out');
  mkdirSync(out);
  writeFileSync(join(out, '.verified-email-finder-out.lock'), live());
  writeFileSync(join(out, 'ledger.attempts.jsonl'), '');
  const r = await run(out, join(d, 'cache.json'), ['--dry-run']);
  assert.equal(r.code, 2);
  assert.match(r.err, /in use by another verified-email-finder run/);
  assert.doesNotMatch(r.err, /not written by verified-email-finder/);
});
