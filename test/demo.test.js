import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';
import { parseCsv } from '../src/csv.js';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
// The script is "<clear its out dir> && node bin/verified-email-finder.js ..."; replay both halves in-process.
const scriptArgs = (name) => pkg.scripts[name].split(' && ').pop().split(/\s+/).slice(2);
const outOf = (name) => scriptArgs(name)[scriptArgs(name).indexOf('--out') + 1];

async function run(name) {
  rmSync(outOf(name), { recursive: true, force: true });
  let out = '';
  let err = '';
  const code = await main(scriptArgs(name), { env: {}, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err };
}

const readme = () => readFileSync('README.md', 'utf8');
const block = (tag) => {
  const m = readme().match(new RegExp(`<!-- ${tag}:start -->\\n\`\`\`text\\n([\\s\\S]*?)\`\`\`\\n<!-- ${tag}:end -->`));
  assert.ok(m, `README has a ${tag} block`);
  return m[1];
};

test('the keyless demo shows every behaviour on synthetic data', async () => {
  const r = await run('demo');
  assert.equal(r.code, 0, r.err);
  const csv = (f) => parseCsv(readFileSync(`out/demo/${f}`, 'utf8'));
  assert.deepEqual(csv('enriched.csv').map((x) => x.first_name), ['Ada', 'Cy', 'Dee', 'Ada', 'Fay']);
  assert.deepEqual(csv('skipped-in-crm.csv').map((x) => x.first_name), ['Bo', 'Ivy']);
  assert.deepEqual(csv('unresolved.csv').map((x) => [x.first_name, x.reason]), [['Eli', 'no-verified-address'], ['Gus', 'ceiling'], ['Hal', 'ceiling']]);
  const ledger = JSON.parse(readFileSync('out/demo/ledger.json', 'utf8'));
  assert.equal(ledger.run.capped, true);
  assert.ok(ledger.totals.spent <= ledger.run.maxCost);
  assert.equal(ledger.totals.errors, 1);
  assert.ok(ledger.totals.wasted > 0);
  assert.ok(ledger.attempts.some((a) => a.outcome === 'refused-ceiling'));
  // Every enriched address has a 'valid' verifier line (live or cached) on its row.
  for (const e of csv('enriched.csv')) assert.equal(e.email_status, 'valid');
});

test('README demo output is exactly what npm run demo prints', async () => {
  assert.equal((await run('demo')).out, block('demo'));
});

test('README dry-run output is exactly what npm run demo:dry prints', async () => {
  assert.equal((await run('demo:dry')).out, block('demo-dry'));
});

test('the demo data is synthetic: every domain is under the reserved .example TLD', () => {
  for (const row of parseCsv(readFileSync('examples/leads.csv', 'utf8'))) assert.match(row.domain, /\.example$/);
});
