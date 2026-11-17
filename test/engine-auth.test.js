import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { summarize } from '../src/run.js';
import { httpError } from '../src/adapters/http.js';
import { person } from './helpers.js';

const auth = () => Object.assign(new Error('HTTP 401 INVALID_API_KEY'), { status: 401 });
const rows = ['A', 'B', 'C', 'D', 'E'].map((x) => person(x, 'Test'));
const failing = (name, kind = 'finder') => {
  const calls = [];
  const a = { name, kind, price: 0.01, billsOn: 'hit', calls };
  if (kind === 'finder') a.find = async (p) => { calls.push(p); throw auth(); };
  if (kind === 'verifier') a.verify = async (e) => { calls.push(e); throw auth(); };
  if (kind === 'crm') a.lookup = async (p) => { calls.push(p); throw auth(); };
  return a;
};
const okFinder = (name, price) => { const calls = []; return { name, kind: 'finder', price, billsOn: 'hit', calls, find: async (p) => { calls.push(p); return { email: `${p.first_name.toLowerCase()}@acme.example` }; } }; };
const okVerifier = () => ({ name: 'v', kind: 'verifier', price: 0.001, billsOn: 'call', verify: async () => ({ status: 'valid' }) });

test('httpError carries the HTTP status', () => {
  assert.equal(httpError('x', { status: 403, body: {} }).status, 403);
});

test('three consecutive auth failures drop a finder for the rest of the run, with a ledger line', async () => {
  const bad = failing('bad');
  const good = okFinder('good', 0.02);
  const r = await runWaterfall({ rows, finders: [bad, good], verifier: okVerifier(), maxCost: 1 });
  assert.equal(bad.calls.length, 3);
  assert.equal(good.calls.length, 5);
  assert.equal(r.enriched.length, 5);
  const dropped = r.ledger.attempts.filter((x) => x.outcome === 'dropped');
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].adapter, 'bad');
  assert.deepEqual(r.ledger.run.dropped, [{ adapter: 'bad', reason: '3 consecutive auth failures (HTTP 401)' }]);
});

test('a non-auth result in between resets the count', async () => {
  let i = 0;
  const flaky = { name: 'flaky', kind: 'finder', price: 0.01, billsOn: 'hit', find: async () => { i++; if (i === 3) return { email: null }; throw auth(); } };
  const six = [...rows, person('F', 'Test'), person('G', 'Test')];
  const r = await runWaterfall({ rows: six, finders: [flaky], verifier: okVerifier(), maxCost: 1 });
  assert.equal(r.ledger.run.dropped.length, 1);
  assert.equal(i, 6, 'two failures, a miss, then three more failures before the drop; row 7 is never sent');
});

test('three auth failures from the verifier halt all paid work; remaining rows say halted', async () => {
  const f = okFinder('f', 0.01);
  const v = failing('v', 'verifier');
  const r = await runWaterfall({ rows, finders: [f], verifier: v, maxCost: 1 });
  assert.equal(v.calls.length, 3);
  assert.equal(f.calls.length, 3);
  assert.match(r.ledger.run.halted, /v: 3 consecutive auth failures/);
  // The verifier never judged rows 1-3 (it failed auth), so they are verifier-unavailable, not rejected.
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['verifier-unavailable', 'verifier-unavailable', 'verifier-unavailable', 'halted', 'halted']);
});

test('three auth failures from the CRM halt the run before any spend', async () => {
  const f = okFinder('f', 0.01);
  const c = failing('c', 'crm');
  const r = await runWaterfall({ rows, finders: [f], verifier: okVerifier(), crm: c, maxCost: 1 });
  assert.equal(c.calls.length, 3);
  assert.equal(f.calls.length, 0);
  assert.equal(r.ledger.totals.spent, 0);
  assert.equal(r.unresolved.filter((x) => x.reason === 'halted').length, 2);
});

test('the summary says DROPPED / HALTED loudly, and a dry run says keys were not tested', async () => {
  const r = await runWaterfall({ rows, finders: [failing('hunter'), okFinder('good', 0.02)], verifier: okVerifier(), maxCost: 1 });
  const text = summarize({ mode: 'live', dryRun: false, maxCost: 1 }, r, { ledger: 'ledger.json' });
  assert.match(text, /DROPPED hunter: 3 consecutive auth failures \(HTTP 401\); check HUNTER_API_KEY/);
  const dry = await runWaterfall({ rows, finders: [okFinder('good', 0.02)], verifier: okVerifier(), dryRun: true });
  assert.match(summarize({ mode: 'live', dryRun: true, maxCost: null }, dry, { ledger: 'ledger.json' }), /a dry run does not test finder or verifier keys/);
});
