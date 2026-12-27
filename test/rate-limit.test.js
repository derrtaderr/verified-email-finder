import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveTransport } from '../src/transport.js';

// Free accounts have tight limits (LeadMagic's trial allows 2 lookups a minute), so a run waits for
// the limit to reset instead of losing the row. A refused call costs nothing, so asking again is safe.
const reply = (status, headers = {}, body = {}) => ({ status, headers: new Headers(headers), text: async () => JSON.stringify(body) });
function rig(replies) {
  const waits = [];
  const notes = [];
  let calls = 0;
  const send = liveTransport({ fetch: async () => replies[Math.min(calls++, replies.length - 1)], sleep: async (ms) => { waits.push(ms); }, now: () => 1_798_333_100_000, notify: (m) => notes.push(m) });
  return { go: () => send({ method: 'GET', url: 'https://api.leadmagic.io/x' }), waits, notes, calls: () => calls };
}

test('a 429 waits as long as Retry-After says, then asks again', async () => {
  const r = rig([reply(429, { 'retry-after': '30' }), reply(200, {}, { email: 'a@acme.example' })]);
  assert.equal((await r.go()).status, 200);
  assert.deepEqual(r.waits, [30_250]);
  assert.match(r.notes[0], /waiting 31s for the api\.leadmagic\.io speed limit/);
});

test('a reset time given as a clock time (LeadMagic) is turned into a wait', async () => {
  const r = rig([reply(429, { 'ratelimit-reset': '1798333140' }), reply(200)]);
  await r.go();
  assert.deepEqual(r.waits, [40_250]);
});

test('with no header to go by, it waits a little longer each time and gives up after three', async () => {
  const r = rig([reply(429)]);
  assert.equal((await r.go()).status, 429);
  assert.deepEqual(r.waits, [2_250, 4_250, 8_250]);
  assert.equal(r.calls(), 4);
});

test('a reset more than about a minute away is a daily limit: no wait', async () => {
  const r = rig([reply(429, { 'retry-after': '80000' })]);
  assert.equal((await r.go()).status, 429);
  assert.deepEqual(r.waits, []);
});

test('Hunter says 403 for its speed limit and 429 for no credits left', async () => {
  const fast = rig([reply(403, {}, { errors: [{ details: 'You have reached the rate limit.' }] }), reply(200)]);
  assert.equal((await fast.go()).status, 200);
  const broke = rig([reply(429, {}, { errors: [{ details: 'You have reached your usage limit.' }] })]);
  assert.equal((await broke.go()).status, 429);
  assert.deepEqual(broke.waits, []);
});

test('any other failure is not repeated', async () => {
  const r = rig([reply(500)]);
  await r.go();
  assert.equal(r.calls(), 1);
});

test('a reset time that has just passed still waits a moment instead of losing the lookup', async () => {
  const r = rig([reply(429, { 'ratelimit-reset': '1798333099' }), reply(200)]);
  assert.equal((await r.go()).status, 200);
  assert.deepEqual(r.waits, [2_250]);
});

test("Hunter's speed limit, once the waits run out, is an outage and never a bad key", async () => {
  const { ADAPTERS, bindAdapter } = await import('../src/adapters/index.js');
  const h = bindAdapter(ADAPTERS.hunter, { key: 'k', transport: async () => ({ status: 403, body: { errors: [{ details: 'You have reached the rate limit.' }] } }) });
  await assert.rejects(h.find({ first_name: 'A', last_name: 'B', domain: 'acme.example' }), (e) => e.status === 429);
});
