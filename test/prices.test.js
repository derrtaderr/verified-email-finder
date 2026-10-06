import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'wf-prices-'));

async function run(args) {
  let out = '';
  let err = '';
  const code = await main(args, { env: {}, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err };
}

const demoWith = (d, prices, extra = []) => {
  writeFileSync(join(d, 'prices.json'), typeof prices === 'string' ? prices : JSON.stringify(prices));
  return ['enrich', join(root, 'examples/leads.csv'), '--providers', 'leadmagic,prospeo,hunter,apollo', '--verify', 'millionverifier',
    '--crm', 'hubspot', '--replay', join(root, 'examples/recordings'), '--out', join(d, 'out'), '--cache', join(d, 'cache.json'),
    '--prices', join(d, 'prices.json'), ...extra];
};

test('regression: every price as a string refuses at start and spends nothing', async () => {
  const d = tmp();
  const all = { leadmagic: '0.05', prospeo: '0.05', hunter: '0.05', apollo: '0.05', millionverifier: '0.05', hubspot: '0.05' };
  const r = await run(demoWith(d, all, ['--max-cost', '0.06']));
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /price for "leadmagic" must be a finite number >= 0/);
  assert.ok(!existsSync(join(d, 'out', 'ledger.json')));
  assert.ok(!existsSync(join(d, 'cache.json')));
});

test('NaN-like, negative and infinite prices refuse at start', async () => {
  for (const bad of ['{"hunter": -0.01}', '{"hunter": null}', '{"hunter": 1e999}', '{"hunter": true}', '{"hunter": {}}']) {
    const r = await run(demoWith(tmp(), bad, ['--max-cost', '1']));
    assert.equal(r.code, 2, bad);
    assert.match(r.err, /price for "hunter" must be a finite number >= 0/, bad);
  }
});

test('an unknown provider name in the prices file refuses at start', async () => {
  const r = await run(demoWith(tmp(), { huntr: 0.02 }, ['--max-cost', '1']));
  assert.equal(r.code, 2);
  assert.match(r.err, /--prices names unknown adapter "huntr"/);
});

test('a prices file that is not a plain object refuses at start', async () => {
  for (const bad of ['[0.01]', 'null', '0.05', '"0.05"']) {
    const r = await run(demoWith(tmp(), bad, ['--max-cost', '1']));
    assert.equal(r.code, 2, bad);
    assert.match(r.err, /--prices must be a JSON object of adapter name to dollars/, bad);
  }
});

test('valid numeric prices still run', async () => {
  const r = await run(demoWith(tmp(), { hunter: 0, leadmagic: 0.012 }, ['--max-cost', '1']));
  assert.equal(r.code, 0, r.err);
});
