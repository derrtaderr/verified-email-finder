import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWaterfall } from '../src/engine.js';
import { liveTransport } from '../src/transport.js';
import { finder, verifier, person } from './helpers.js';

// Ctrl-C finishes the call in flight and buys nothing after it, even in the middle of a person.
test('a stop during the first provider call: no other provider and no verifier is paid', async () => {
  let stopped = false;
  const a = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const real = a.find.bind(a);
  a.find = async (p) => { stopped = true; return real(p); };
  const b = finder('b', 0.02, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.001, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill'), person('Bo', 'Reed')], finders: [a, b], verifier: v, maxCost: 1, shouldStop: () => stopped });
  assert.equal(a.calls.length, 1);
  assert.equal(b.calls.length + v.calls.length, 0);
  assert.equal(r.ledger.totals.spent, 0.01);
  assert.equal(r.ledger.run.interrupted, true);
  assert.deepEqual(r.unresolved.map((x) => x.reason), ['interrupted', 'interrupted']);
});

test('a stop during a speed-limit wait ends the wait and does not ask again', async () => {
  const stop = new AbortController();
  let calls = 0;
  const send = liveTransport({ signal: stop.signal, fetch: async () => { calls++; return { status: 429, headers: new Headers({ 'retry-after': '60' }), text: async () => '{}' }; } });
  const started = Date.now();
  const answer = send({ method: 'GET', url: 'https://api.leadmagic.io/x' });
  setTimeout(() => stop.abort(), 20);
  assert.equal((await answer).status, 429);
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 5_000);
});

test('a stop during the last person counts as interrupted, for a finder, the verifier and the CRM', async () => {
  const mail = { 'Ada Quill': 'ada@acme.example' };
  for (const who of ['finder', 'verifier', 'crm']) {
    let stopped = false;
    const refused = async () => { stopped = true; throw Object.assign(new Error('refused'), { status: 429 }); };
    const f = finder('f', 0.01, mail); const v = verifier('v', 0.001, {});
    const crm = { name: 'c', kind: 'crm', lookup: who === 'crm' ? refused : async () => ({ present: false }) };
    if (who === 'finder') f.find = refused;
    if (who === 'verifier') v.verify = refused;
    const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [f], verifier: v, crm, maxCost: 1, shouldStop: () => stopped });
    assert.equal(r.ledger.run.interrupted, true, who);
    assert.equal(r.unresolved[0].reason, 'interrupted', who);
  }
});
