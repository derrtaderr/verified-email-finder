import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';
import { parseCsv } from '../src/csv.js';
import { CACHE_MARKER } from '../src/cache.js';

const cacheFile = (entries) => [JSON.stringify(CACHE_MARKER), ...Object.entries(entries).map(([k, v]) => JSON.stringify({ k, v }))].join('\n') + '\n';

const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'wf-cli-'));

async function run(args, env = {}) {
  let out = '';
  let err = '';
  const code = await main(args, { env, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err };
}

const replayArgs = (out, extra = []) => ['enrich', fx('leads.csv'), '--providers', 'hunter,leadmagic', '--verify', 'millionverifier',
  '--replay', fx('recordings'), '--out', out, '--cache', join(out, 'cache.json'), ...extra];

test('refuses at start, naming every missing key, and spends nothing', async () => {
  const r = await run(['enrich', fx('leads.csv'), '--providers', 'hunter,apollo', '--verify', 'millionverifier', '--crm', 'hubspot'], { HUNTER_API_KEY: 'x' });
  assert.equal(r.code, 2);
  for (const k of ['APOLLO_API_KEY', 'MILLIONVERIFIER_API_KEY', 'HUBSPOT_ACCESS_TOKEN']) assert.match(r.err, new RegExp(k));
  assert.doesNotMatch(r.err, /HUNTER_API_KEY/);
});

test('refuses without --verify: an unverified address is never an answer', async () => {
  const r = await run(['enrich', fx('leads.csv'), '--providers', 'hunter', '--replay', fx('recordings')]);
  assert.equal(r.code, 2);
  assert.match(r.err, /--verify is required/);
});

test('refuses an unknown adapter and an adapter in the wrong slot', async () => {
  assert.match((await run(['enrich', fx('leads.csv'), '--providers', 'clay', '--verify', 'millionverifier', '--replay', fx('recordings')])).err, /unknown adapter "clay"/);
  const r = await run(['enrich', fx('leads.csv'), '--providers', 'hubspot', '--verify', 'millionverifier', '--replay', fx('recordings')]);
  assert.equal(r.code, 2);
  assert.match(r.err, /"hubspot" is a crm, not a finder/);
});

test('refuses a CSV without first_name, last_name and domain columns', async () => {
  const d = tmp();
  writeFileSync(join(d, 'bad.csv'), 'name,company\nAda Quill,Acme\n');
  const r = await run(['enrich', join(d, 'bad.csv'), '--providers', 'hunter', '--verify', 'millionverifier', '--replay', fx('recordings')]);
  assert.equal(r.code, 2);
  assert.match(r.err, /missing column\(s\): first_name, last_name, domain/);
});

test('refuses a missing file and a bad --max-cost', async () => {
  assert.equal((await run(['enrich', '/nope.csv', '--providers', 'hunter', '--verify', 'millionverifier', '--replay', fx('recordings')])).code, 2);
  const r = await run([...replayArgs(tmp()), '--max-cost', 'twenty']);
  assert.equal(r.code, 2);
  assert.match(r.err, /--max-cost must be a number/);
});

test('replay run writes enriched, skipped, unresolved CSVs and the ledger; no keys needed', async () => {
  const d = tmp();
  const r = await run(replayArgs(d, ['--max-cost', '1']));
  assert.equal(r.code, 0, r.err);
  const enriched = parseCsv(readFileSync(join(d, 'enriched.csv'), 'utf8'));
  // hunter is pricier than leadmagic, so leadmagic goes first and its Ada answer verifies.
  assert.deepEqual(enriched.map((x) => [x.first_name, x.email, x.email_source, x.title]), [['Ada', 'ada.quill@acme.example', 'leadmagic', 'VP Revenue']]);
  assert.ok(existsSync(join(d, 'skipped-in-crm.csv')));
  const unresolved = parseCsv(readFileSync(join(d, 'unresolved.csv'), 'utf8'));
  assert.deepEqual(unresolved.map((x) => x.reason), ['no-verified-address']);
  const ledger = JSON.parse(readFileSync(join(d, 'ledger.json'), 'utf8'));
  assert.equal(ledger.run.mode, 'replay');
  assert.equal(ledger.run.maxCost, 1);
  assert.ok(existsSync(join(d, 'cache.json')));
  assert.match(r.out, /enriched\s+1/);
});

test('dry run writes only the ledger with a projection and leaves the cache alone', async () => {
  const d = tmp();
  const r = await run(replayArgs(d, ['--dry-run', '--max-cost', '0.05']));
  assert.equal(r.code, 0, r.err);
  assert.ok(!existsSync(join(d, 'enriched.csv')));
  assert.ok(!existsSync(join(d, 'cache.json')));
  const ledger = JSON.parse(readFileSync(join(d, 'ledger.json'), 'utf8'));
  assert.equal(ledger.projection.rowsNeedingSpend, 2);
  assert.match(r.out, /dry run/i);
  assert.match(r.out, /projected spend \$0\.0216 to \$0\.0832/);
});

test('a real run without --max-cost refuses unless --no-ceiling is explicit', async () => {
  const r = await run(replayArgs(tmp()));
  assert.equal(r.code, 2);
  assert.match(r.err, /--max-cost is required for a real run \(or pass --no-ceiling\)/);
  const ok = await run([...replayArgs(tmp()), '--no-ceiling']);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.err, /--no-ceiling: nothing caps spend on this run/);
});

test('--no-ceiling and --max-cost together refuse; a dry run needs neither', async () => {
  const both = await run([...replayArgs(tmp()), '--no-ceiling', '--max-cost', '1']);
  assert.equal(both.code, 2);
  assert.match(both.err, /--no-ceiling and --max-cost contradict/);
  assert.equal((await run([...replayArgs(tmp()), '--dry-run'])).code, 0);
});

test('--prices overrides an adapter price and the ladder re-sorts', async () => {
  const d = tmp();
  writeFileSync(join(d, 'prices.json'), JSON.stringify({ hunter: 0.001 }));
  const r = await run(replayArgs(d, ['--prices', join(d, 'prices.json'), '--max-cost', '1']));
  assert.equal(r.code, 0, r.err);
  const ledger = JSON.parse(readFileSync(join(d, 'ledger.json'), 'utf8'));
  assert.deepEqual(ledger.run.finders, ['hunter', 'leadmagic']);
});

test('--help prints usage and exits 0', async () => {
  const r = await run(['--help']);
  assert.equal(r.code, 0);
  assert.match(r.out, /verified-email-finder enrich <leads\.csv>/);
});

test('--fresh on a dry run never touches an existing cache file', async () => {
  const d = tmp();
  const cachePath = join(d, 'cache.json');
  writeFileSync(cachePath, cacheFile({ 'finder:leadmagic:ada|quill|acme.example': { email: 'ada.quill@acme.example' } }));
  const before = readFileSync(cachePath, 'utf8');
  const r = await run([...replayArgs(d), '--dry-run', '--fresh']);
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(cachePath, 'utf8'), before);
});

test('--fresh ignores cached answers on a real run (it re-buys and overwrites the cache)', async () => {
  const d = tmp();
  const cachePath = join(d, 'cache.json');
  writeFileSync(cachePath, cacheFile({ 'finder:leadmagic:ada|quill|acme.example': { email: null } }));
  const r = await run([...replayArgs(d), '--fresh', '--max-cost', '1']);
  assert.equal(r.code, 0, r.err);
  const enriched = parseCsv(readFileSync(join(d, 'enriched.csv'), 'utf8'));
  assert.equal(enriched[0].email, 'ada.quill@acme.example');
});

test('the remaining start refusals each exit 2 with their message', async () => {
  const d = tmp();
  writeFileSync(join(d, 'header-only.csv'), 'first_name,last_name,domain\n');
  writeFileSync(join(d, 'prices.json'), '{oops');
  const cases = [
    [[...replayArgs(d), '--bogus'], /unknown flag --bogus/],
    [['frobnicate', fx('leads.csv')], /unknown command "frobnicate"/],
    [['enrich', join(d, 'header-only.csv'), '--providers', 'hunter', '--verify', 'millionverifier', '--replay', fx('recordings')], /has no data rows/],
    [[...replayArgs(d), '--prices', join(d, 'prices.json')], /is not a readable JSON file/],
    [['enrich', fx('leads.csv'), '--providers', 'hunter', '--verify', 'millionverifier', '--replay', join(d, 'nope')], /does not exist/],
    [['enrich', fx('leads.csv'), '--verify', 'millionverifier', '--replay', fx('recordings')], /--providers is required/],
  ];
  for (const [args, re] of cases) {
    const r = await run(args);
    assert.equal(r.code, 2, `${args.join(' ')} -> ${r.err}`);
    assert.match(r.err, re);
  }
});

test('a corrupt cache file is a refusal at start, before any spend', async () => {
  const d = tmp();
  writeFileSync(join(d, 'cache.json'), '{not json');
  const r = await run(replayArgs(d, ['--max-cost', '1']));
  assert.equal(r.code, 2);
  assert.match(r.err, /cache file .* is not a verified-email-finder cache/);
  assert.ok(!existsSync(join(d, 'ledger.json')));
});

test('a cache with unreadable lines runs and warns how many were skipped', async () => {
  const d = tmp();
  writeFileSync(join(d, 'cache.json'), `${JSON.stringify(CACHE_MARKER)}\nnot json\n`);
  const r = await run(replayArgs(d, ['--max-cost', '1']));
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, /cache .*cache\.json had 1 unreadable line\(s\); skipped them/);
});

test('--help says the ceiling is per run', async () => {
  assert.match((await run(['--help'])).out, /--max-cost N .*per run/s);
});

// F9: a CSV path that is a directory is a refusal (exit 2, cannot read), not a crash.
test('a CSV path that is a directory refuses with cannot read, exit 2', async () => {
  const d = tmp();
  const r = await run(['enrich', d, '--providers', 'leadmagic', '--verify', 'millionverifier', '--replay', fx('recordings'), '--max-cost', '1']);
  assert.equal(r.code, 2);
  assert.match(r.err, /refused: cannot read /);
});
