import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { summarize } from '../src/run.js';
import { finder, verifier, person } from './helpers.js';

// An address nobody can verify is money spent on nothing, so a verifier that is down stops the buying.
const down = () => Object.assign(new Error('millionverifier: HTTP 500 internal'), { status: 500 });
const names = ['Ada', 'Bo', 'Cy', 'Di', 'Ed'];
const rows = names.map((f) => person(f, 'Quill'));
const all = (d) => Object.fromEntries(names.map((f) => [`${f} Quill`, `${f.toLowerCase()}@${d}acme.example`]));
const errs = (d, who = names) => Object.fromEntries(who.map((f) => [`${f.toLowerCase()}@${d}acme.example`, down()]));

test('one row: after the verifier errors, the next finder is not bought', async () => {
  const a = finder('a', 0.01, all(''));
  const b = finder('b', 0.02, all('eu.'));
  const r = await runWaterfall({ rows: rows.slice(0, 1), finders: [a, b], verifier: verifier('v', 0.002, errs('')), maxCost: 1 });
  assert.equal(b.calls.length, 0);
  assert.equal(r.unresolved[0].reason, 'verifier-unavailable');
});

test('three verifier errors in a row halt the run and say to re-run later', async () => {
  const a = finder('a', 0.01, all(''));
  const r = await runWaterfall({ rows, finders: [a], verifier: verifier('v', 0.002, errs('')), maxCost: 1, mode: 'replay' });
  assert.equal(a.calls.length, 3);
  assert.match(r.ledger.run.halted, /^v: 3 consecutive errors/);
  const text = summarize({ mode: 'replay', dryRun: false, maxCost: 1 }, r, { ledger: 'l' });
  assert.match(text, /HALTED v: 3 consecutive errors.*re-run later/);
});

test('a verifier that recovers does not halt the run', async () => {
  const a = finder('a', 0.01, all(''));
  const v = verifier('v', 0.002, { ...errs('', ['Ada', 'Bo', 'Di', 'Ed']), 'cy@acme.example': 'valid' });
  const r = await runWaterfall({ rows, finders: [a], verifier: v, maxCost: 1 });
  assert.equal(r.ledger.run.halted, null);
  assert.equal(r.enriched.length, 1);
});
