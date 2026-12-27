import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { ADAPTERS, bindAdapter } from '../src/adapters/index.js';
import { finder, verifier, person } from './helpers.js';

// What each provider really answers to a wrong key (read from the live APIs on 2026-12-26). Two do
// not say 401: Prospeo answers 400 with a code, MillionVerifier answers 200 with an error field.
const BAD_KEY = {
  leadmagic: { status: 401, body: { code: 'invalid_api_key', title: 'Invalid API Key' } },
  prospeo: { status: 400, body: { error: true, error_code: 'INVALID_API_KEY' } },
  hunter: { status: 401, body: { errors: [{ id: 'authentication_failed', code: 401 }] } },
  apollo: { status: 401, body: { error: 'Invalid API key.' } },
  millionverifier: { status: 200, body: { result: 'error', resultcode: 4, credits: 0, error: 'Apikey not found' } },
};
const bound = (name) => bindAdapter(ADAPTERS[name], { key: 'wrong', transport: async () => BAD_KEY[name] });
const rows = ['Ada', 'Bo', 'Cy', 'Di', 'Ed'].map((f) => person(f, 'Quill'));

for (const name of ['leadmagic', 'prospeo', 'hunter', 'apollo']) {
  test(`${name}: a wrong key drops the provider after three rows`, async () => {
    const r = await runWaterfall({ rows, finders: [bound(name)], verifier: verifier('v', 0.001, {}), maxCost: 1 });
    assert.deepEqual(r.ledger.run.dropped.map((d) => d.adapter), [name]);
    assert.equal(r.ledger.byAdapter[name].calls, 3);
  });
}

test('millionverifier: a wrong key halts the run after three answers, not the whole list', async () => {
  const f = finder('f', 0.01, Object.fromEntries(rows.map((p) => [`${p.first_name} Quill`, `${p.first_name.toLowerCase()}@acme.example`])));
  const r = await runWaterfall({ rows, finders: [f], verifier: bound('millionverifier'), maxCost: 1 });
  assert.match(r.ledger.run.halted ?? '', /^millionverifier: 3 consecutive auth failures/);
  assert.equal(f.calls.length, 3);
});
