import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { normalizeDomain } from '../src/domain.js';
import { personKey } from '../src/cache.js';
import { runWaterfall } from '../src/engine.js';
import { replayTransport } from '../src/transport.js';
import { ADAPTERS, bindAdapter } from '../src/adapters/index.js';
import { finder, verifier } from './helpers.js';

test('normalizeDomain strips scheme, www., port, path, trailing dot and case', () => {
  for (const [raw, want] of [
    ['https://www.Acme.example/', 'acme.example'],
    ['http://acme.example:8080/about?x=1', 'acme.example'],
    ['ACME.example.', 'acme.example'],
    ['  www.acme.example  ', 'acme.example'],
    ['acme.example', 'acme.example'],
    ['mail.acme.example', 'mail.acme.example'],
  ]) assert.equal(normalizeDomain(raw), want, raw);
});

test('acme and www.acme are one person in the cache key', () => {
  const p = { first_name: 'Ada', last_name: 'Quill' };
  assert.equal(personKey({ ...p, domain: 'acme.example' }), personKey({ ...p, domain: 'https://www.Acme.example/' }));
});

test('https://www.Acme.example/ is suppressed when acme.example is in the CRM', async () => {
  const transport = replayTransport(fileURLToPath(new URL('./fixtures/recordings', import.meta.url)));
  const crm = bindAdapter(ADAPTERS.hubspot, { key: 'REDACTED', transport });
  const f = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const r = await runWaterfall({ rows: [{ first_name: 'Ada', last_name: 'Quill', domain: 'https://www.Acme.example/' }], finders: [f], verifier: verifier('v', 0.001, {}), crm, maxCost: 1 });
  assert.equal(r.skipped.length, 1);
  assert.equal(f.calls.length, 0);
  assert.equal(r.skipped[0].domain, 'https://www.Acme.example/', 'the output keeps the user value');
});

test('finders receive the normalized domain', async () => {
  const f = finder('a', 0.01, {});
  await runWaterfall({ rows: [{ first_name: 'Ada', last_name: 'Quill', domain: 'WWW.acme.example' }], finders: [f], verifier: verifier('v', 0.001, {}), maxCost: 1 });
  assert.equal(f.calls[0].domain, 'acme.example');
});
