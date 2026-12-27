import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

// N3: one run per out dir. A dry run, or a run on another cache, sharing a live run's --out
// would rotate its journal or overwrite its enriched.csv.
const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'wf-outlock-'));
const bin = join(root, 'bin/verified-email-finder.js');
const args = (out, cache, extra = []) => [bin, 'enrich', join(root, 'examples/leads.csv'), '--providers', 'leadmagic,prospeo,hunter,apollo', '--verify', 'millionverifier',
  '--crm', 'hubspot', '--replay', join(root, 'examples/recordings'), '--out', out, '--cache', cache, '--max-cost', '1', ...extra];
const env = (delay) => ({ PATH: process.env.PATH, ...(delay ? { VERIFIED_EMAIL_FINDER_REPLAY_DELAY_MS: String(delay) } : {}) });
const runSync = (a) => spawnSync(process.execPath, a, { cwd: scratch, env: env(0), encoding: 'utf8' });

async function waitForPaid(out) {
  const p = join(out, 'ledger.attempts.jsonl');
  for (let i = 0; i < 200; i++) {
    if (existsSync(p) && readFileSync(p, 'utf8').split('\n').some((l) => /"cost":0\.0[1-9]/.test(l))) return;
    await sleep(25);
  }
  throw new Error('never reached a paid call');
}

test('a dry run, and a run on another cache, refuse an --out a live run is writing; its journal stays whole', async () => {
  const d = mkdtempSync(join(scratch, 'a-'));
  const out = join(d, 'out');
  const a = spawn(process.execPath, args(out, join(d, 'cacheA.json')), { cwd: scratch, env: env(100) });
  let aErr = '';
  a.stderr.on('data', (b) => { aErr += b; });
  const aDone = new Promise((res) => a.on('exit', res));
  await waitForPaid(out);

  const dry = runSync(args(out, join(d, 'cacheB.json'), ['--dry-run']));
  assert.equal(dry.status, 2, dry.stderr);
  assert.match(dry.stderr, /--out .*out is in use by another verified-email-finder run \(pid \d+, started 20\d\d-/);
  const other = runSync(args(out, join(d, 'cacheC.json')));
  assert.equal(other.status, 2, other.stderr);
  assert.match(other.stderr, /--out .*out is in use by another verified-email-finder run/);

  assert.equal(await aDone, 0, aErr);
  const lines = readFileSync(join(out, 'ledger.attempts.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.filter((l) => l['verified-email-finder'] === 'attempts').length, 1, 'one journal header: nothing was mixed in');
  const ledger = JSON.parse(readFileSync(join(out, 'ledger.json'), 'utf8'));
  assert.equal(lines.length - 1, ledger.attempts.length, 'the journal holds exactly the live run\'s attempts');
  assert.ok(!existsSync(join(out, '.verified-email-finder-out.lock')), 'the out lock is released at the end');
});
