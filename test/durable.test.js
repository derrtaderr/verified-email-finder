import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepare, execute } from '../src/run.js';
import { openCache, personKey } from '../src/cache.js';
import { parseCsv } from '../src/csv.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'wf-dur-'));
const demoOpts = (d) => ({
  csv: join(root, 'examples/leads.csv'), providers: 'leadmagic,hunter,apollo', verify: 'millionverifier', crm: 'hubspot',
  replay: join(root, 'examples/recordings'), out: join(d, 'out'), cache: join(d, 'cache.json'), maxCost: '1',
});
const journal = (d) => {
  const p = join(d, 'out', 'ledger.attempts.jsonl');
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8').split('\n').slice(1).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
};
const paid = (lines) => lines.filter((l) => l.cost > 0 && !l.cached);
const lineKey = (l) => (l.kind === 'verifier' ? `verify:${l.adapter}:${l.email}` : null);

test('a crash after N paid calls leaves those N in the cache, the attempts journal and ledger.json', async () => {
  const d = tmp();
  const p = prepare(demoOpts(d), {});
  const lm = p.finders.find((f) => f.name === 'leadmagic');
  const real = lm.find;
  let answered = 0;
  lm.find = async (person) => {
    const r = await real(person);
    if (r.email && ++answered === 3) return { get email() { throw new Error('simulated crash'); } };
    return r;
  };
  await assert.rejects(execute(p), /simulated crash/);
  const lines = journal(d);
  const bought = paid(lines);
  assert.ok(bought.length >= 4, `journal holds the paid attempts (${bought.length})`);
  const cache = openCache(join(d, 'cache.json'), { replay: true });
  for (const l of bought.filter((x) => x.kind === 'verifier')) assert.ok(cache.get(lineKey(l)), `cached ${lineKey(l)}`);
  assert.ok(cache.get('finder:leadmagic:ada|quill|northwind.example'));
  const ledger = JSON.parse(readFileSync(join(d, 'out', 'ledger.json'), 'utf8'));
  assert.match(ledger.run.crashed, /simulated crash/);
  assert.equal(ledger.attempts.length, lines.length);
});

function startDemo(d, { delay = 120 } = {}) {
  const args = [join(root, 'bin/verified-email-finder.js'), 'enrich', join(root, 'examples/leads.csv'), '--providers', 'leadmagic,hunter,apollo', '--verify', 'millionverifier',
    '--crm', 'hubspot', '--replay', join(root, 'examples/recordings'), '--out', join(d, 'out'), '--cache', join(d, 'cache.json'), '--max-cost', '1'];
  let err = '';
  const child = spawn(process.execPath, args, { cwd: d, env: { PATH: process.env.PATH, VERIFIED_EMAIL_FINDER_REPLAY_DELAY_MS: String(delay) } });
  child.stderr.on('data', (b) => { err += b; });
  const done = new Promise((res) => child.on('exit', (code, signal) => res({ code, signal, err: () => err })));
  return { child, done };
}
async function waitForPaid(d, n) {
  for (let i = 0; i < 200; i++) { if (paid(journal(d)).length >= n) return; await sleep(25); }
  throw new Error('run never reached the paid calls');
}

test('SIGKILL mid-run: every paid attempt in the journal is also in the cache', async () => {
  const d = tmp();
  const { child, done } = startDemo(d);
  await waitForPaid(d, 3);
  child.kill('SIGKILL');
  await done;
  const bought = paid(journal(d));
  assert.ok(bought.length >= 3);
  const cache = openCache(join(d, 'cache.json'), { replay: true });
  for (const l of bought.filter((x) => x.kind === 'verifier')) assert.ok(cache.get(lineKey(l)), `cached ${lineKey(l)}`);
  const leads = parseCsv(readFileSync(join(root, 'examples/leads.csv'), 'utf8'));
  for (const l of bought.filter((x) => x.kind === 'finder')) {
    assert.notEqual(cache.get(`finder:${l.adapter}:${personKey(leads[l.row - 1])}`), undefined, `cached finder answer row ${l.row}`);
  }
});

test('SIGINT finishes the in-flight call, saves the ledger and outputs, and exits non-zero saying what was saved', async () => {
  const d = tmp();
  const { child, done } = startDemo(d);
  await waitForPaid(d, 2);
  child.kill('SIGINT');
  const r = await done;
  assert.equal(r.code, 130, r.err());
  assert.match(r.err(), /interrupted: saved \d+ attempts \(\$\d+\.\d{4} spent\) to .*ledger\.json; every paid answer is in the cache; re-run the same command to continue/);
  const ledger = JSON.parse(readFileSync(join(d, 'out', 'ledger.json'), 'utf8'));
  assert.equal(ledger.run.interrupted, true);
  assert.equal(ledger.attempts.length, journal(d).length);
  assert.ok(existsSync(join(d, 'out', 'enriched.csv')));
  assert.ok(ledger.attempts.some((a) => a.reason === 'interrupted'), 'it stopped early; the rest are marked interrupted');
});

test('after SIGKILL (no ledger.json yet) re-running the same command works and keeps the killed run\'s journal', async () => {
  const d = tmp();
  const { child, done } = startDemo(d);
  await waitForPaid(d, 2);
  child.kill('SIGKILL');
  await done;
  assert.ok(!existsSync(join(d, 'out', 'ledger.json')));
  const killedText = readFileSync(join(d, 'out', 'ledger.attempts.jsonl'), 'utf8');
  const again = startDemo(d, { delay: 0 });
  const r = await again.done;
  assert.equal(r.code, 0, r.err());
  const rotated = readdirSync(join(d, 'out')).filter((f) => /^ledger\.attempts\..+\.jsonl$/.test(f));
  assert.equal(rotated.length, 1, `rotated: ${rotated}`);
  assert.equal(readFileSync(join(d, 'out', rotated[0]), 'utf8'), killedText, 'the killed run record is kept byte for byte');
});

test('--overwrite never truncates an attempts journal; it is rotated aside', async () => {
  const d = tmp();
  mkdirSync(join(d, 'out'));
  writeFileSync(join(d, 'out', 'ledger.attempts.jsonl'), 'someone else\'s lines\n');
  const p = prepare({ ...demoOpts(d), overwrite: true }, {});
  await execute(p);
  const rotated = readdirSync(join(d, 'out')).filter((f) => /^ledger\.attempts\..+\.jsonl$/.test(f));
  assert.equal(rotated.length, 1);
  assert.equal(readFileSync(join(d, 'out', rotated[0]), 'utf8'), 'someone else\'s lines\n');
});

test('ledger.json carries spend across every run kept in this out dir; the summary says the ceiling is per run', async () => {
  const d = tmp();
  const one = await execute(prepare({ ...demoOpts(d), fresh: true }, {}));
  const two = await execute(prepare({ ...demoOpts(d), fresh: true }, {}));
  const s1 = one.result.ledger.totals.spent;
  const s2 = two.result.ledger.totals.spent;
  assert.ok(s1 > 0 && s2 > 0);
  assert.equal(two.result.ledger.totals.spentAllRuns, Math.round((s1 + s2) * 1e6) / 1e6);
  assert.equal(two.result.ledger.totals.runsInOutDir, 2);
  assert.match(two.summary, /spent across 2 runs in this out dir \$0\.\d{4}; the ceiling is per run/);
  assert.match(one.summary, /ceiling \$1\.0000 per run/);
});
