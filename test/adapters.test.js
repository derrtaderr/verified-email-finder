import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { replayTransport } from '../src/transport.js';
import { ADAPTERS, bindAdapter } from '../src/adapters/index.js';

const transport = replayTransport(fileURLToPath(new URL('./fixtures/recordings', import.meta.url)));
const bind = (name) => bindAdapter(ADAPTERS[name], { key: 'REDACTED', transport });
const P = (first, last) => ({ first_name: first, last_name: last, domain: 'acme.example' });

test('registry: every adapter declares kind, envKey, price and billsOn', () => {
  for (const [name, a] of Object.entries(ADAPTERS)) {
    assert.equal(a.name, name);
    assert.ok(['finder', 'verifier', 'crm'].includes(a.kind), name);
    assert.match(a.envKey, /^[A-Z_]+$/, name);
    assert.equal(typeof a.price, 'number', name);
    assert.ok(['hit', 'call'].includes(a.billsOn), name);
  }
  assert.deepEqual(Object.keys(ADAPTERS).sort(), ['apollo', 'hubspot', 'hunter', 'leadmagic', 'millionverifier', 'prospeo']);
});

for (const name of ['leadmagic', 'prospeo', 'hunter', 'apollo']) {
  test(`${name}: a hit returns the address, a not-found returns null, an outage throws`, async () => {
    const f = bind(name);
    assert.match((await f.find(P('Ada', 'Quill'))).email, /@acme\.example$/i);
    assert.equal((await f.find(P('Bo', 'Reed'))).email, null);
    if (name === 'apollo') assert.equal((await f.find(P('Cy', 'Vale'))).email, null);
    else await assert.rejects(f.find(P('Cy', 'Vale')));
  });
}

test('apollo: the locked placeholder address is a miss, never a claim', async () => {
  assert.equal((await bind('apollo').find(P('Bo', 'Reed'))).email, null);
});

test('prospeo: an auth failure is an error, not a miss', async () => {
  await assert.rejects(bind('prospeo').find(P('Cy', 'Vale')), /401|INVALID_API_KEY/);
});

test('millionverifier maps ok to valid and everything else to a rejecting status', async () => {
  const v = bind('millionverifier');
  assert.equal((await v.verify('ada@acme.example')).status, 'valid');
  assert.equal((await v.verify('bo@acme.example')).status, 'catch-all');
  assert.equal((await v.verify('cy@acme.example')).status, 'invalid');
  await assert.rejects(v.verify('dee@acme.example'), /Insufficient credits/);
});

test('hubspot: searches by name + email domain, or by email OR name + domain when the row has an email', async () => {
  const c = bind('hubspot');
  assert.deepEqual(await c.lookup(P('Ada', 'Quill')), { present: true, id: '501' });
  assert.deepEqual(await c.lookup({ ...P('Bo', 'Reed'), email: 'bo@acme.example' }), { present: false });
  await assert.rejects(c.lookup(P('Cy', 'Vale')), /429/);
});

test('replay: an unrecorded request is a loud error naming the request', async () => {
  await assert.rejects(transport({ method: 'GET', url: 'https://nowhere.example/x' }), /no recording for GET https:\/\/nowhere\.example\/x/);
});

test('bindAdapter honours a price override', () => {
  assert.equal(bindAdapter(ADAPTERS.hunter, { key: 'k', transport, price: 0.5 }).price, 0.5);
});

test('millionverifier: an "error" or unrecognised result is an outage (throws), never a verdict', async () => {
  const v = bind('millionverifier');
  await assert.rejects(v.verify('eve@acme.example'), /millionverifier: result "error"/);
  await assert.rejects(v.verify('fox@acme.example'), /millionverifier: result ""/);
});

test('a verifier error result is not cached, so the next run asks again', async () => {
  const { runWaterfall } = await import('../src/engine.js');
  const { openCache } = await import('../src/cache.js');
  const cache = openCache(null);
  const finder = { name: 'f', kind: 'finder', price: 0.01, billsOn: 'hit', find: async () => ({ email: 'eve@acme.example' }) };
  const r = await runWaterfall({ rows: [P('Eve', 'Nash')], finders: [finder], verifier: bind('millionverifier'), cache, maxCost: 1 });
  assert.equal(r.ledger.attempts.find((x) => x.kind === 'verifier').outcome, 'error');
  assert.equal(cache.get('verify:millionverifier:eve@acme.example'), undefined);
});

test('hubspot: a stale sheet email still finds the contact by name + domain (filterGroups are ORed)', async () => {
  assert.deepEqual(await bind('hubspot').lookup({ ...P('Ada', 'Quill'), email: 'old.address@acme.example' }), { present: true, id: '501' });
});
