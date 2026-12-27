import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { liveTransport } from '../src/transport.js';
import { ADAPTERS, bindAdapter } from '../src/adapters/index.js';

const listen = (handler) => new Promise((done) => { const s = createServer(handler).listen(0, '127.0.0.1', () => done(s)); });
const at = (s) => `http://127.0.0.1:${s.address().port}/`;

test('a redirect is reported as an outage, never followed with the key and the person on it', async () => {
  let reached = 0;
  const other = await listen((q, r) => { reached++; r.end('{"email":"x@acme.example"}'); });
  const provider = await listen((q, r) => { r.writeHead(307, { location: at(other) }); r.end(); });
  try {
    const send = liveTransport();
    const lead = bindAdapter(ADAPTERS.leadmagic, { key: 'SECRET', transport: (req) => send({ ...req, url: at(provider) }) });
    await assert.rejects(lead.find({ first_name: 'Ada', last_name: 'Quill', domain: 'acme.example' }), (e) => e.status === 307 && /leadmagic: HTTP 307/.test(e.message));
    assert.equal(reached, 0);
  } finally { other.close(); provider.close(); }
});

test('a long error is cut after the key is taken out, so no part of the key is left at the end', async () => {
  const KEY = 'SECRETKEY-0123456789';
  for (let pad = 180; pad < 320; pad++) {
    const hunter = bindAdapter(ADAPTERS.hunter, { key: KEY, transport: async () => ({ status: 500, body: `${'x'.repeat(pad)}${KEY} tail` }) });
    await assert.rejects(hunter.find({ first_name: 'A', last_name: 'B', domain: 'acme.example' }), (e) => {
      assert.doesNotMatch(e.message, /SECRET/, `pad ${pad}`);
      assert.ok(e.message.length <= 300, 'still cut');
      return true;
    });
  }
});
