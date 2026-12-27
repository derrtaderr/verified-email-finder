import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { summarize } from '../src/run.js';
import { ADAPTERS, bindAdapter } from '../src/adapters/index.js';
import { finder, verifier, person } from './helpers.js';

// Running out of credits is not a bad key and not an outage: the advice is to add credits.
const BROKE = {
  leadmagic: { status: 402, body: { code: 'insufficient_credits' } },
  hunter: { status: 429, body: { errors: [{ id: 'too_many_requests', details: 'You have reached your usage limit. Upgrade your plan if necessary.' }] } },
  millionverifier: { status: 200, body: { result: 'error', resultcode: 4, error: 'Insufficient credits' } },
};
const bound = (name) => bindAdapter(ADAPTERS[name], { key: 'k', transport: async () => BROKE[name] });
const rows = ['Ada', 'Bo', 'Cy', 'Di', 'Ed'].map((f) => person(f, 'Quill'));
const text = (r) => summarize({ mode: 'live', dryRun: false, maxCost: 1 }, r, { ledger: 'l' });

for (const name of ['leadmagic', 'hunter']) {
  test(`${name}: no credits left drops the provider and says to add credits`, async () => {
    const r = await runWaterfall({ rows, finders: [bound(name)], verifier: verifier('v', 0.001, {}), maxCost: 1 });
    assert.equal(r.ledger.byAdapter[name].calls, 3);
    assert.match(text(r), new RegExp(`DROPPED ${name}: out of credits; add credits to your ${name} account`));
  });
}

test('millionverifier: no credits left halts the run and says to add credits', async () => {
  const f = finder('f', 0.01, Object.fromEntries(rows.map((p) => [`${p.first_name} Quill`, `${p.first_name.toLowerCase()}@acme.example`])));
  const r = await runWaterfall({ rows, finders: [f], verifier: bound('millionverifier'), maxCost: 1 });
  assert.equal(f.calls.length, 3);
  assert.match(text(r), /HALTED millionverifier: out of credits; .*add credits to your millionverifier account/);
});
