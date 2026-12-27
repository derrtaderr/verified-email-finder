import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWaterfall } from '../src/engine.js';
import { openCache, personKey, CACHE_MARKER } from '../src/cache.js';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { finder, verifier, person } from './helpers.js';

const tmp = () => join(mkdtempSync(join(tmpdir(), 'wf-')), 'cache.json');

test('person key is lowercased and trimmed', () => {
  assert.equal(personKey({ first_name: ' Ada ', last_name: 'QUILL', domain: 'Acme.Example ' }), 'ada|quill|acme.example');
});

test('two identical rows in one file pay once', async () => {
  const f = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  const v = verifier('v', 0.002, { 'ada@acme.example': 'valid' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill'), person('ada', 'quill')], finders: [f], verifier: v, cache: openCache(tmp()) });
  assert.equal(f.calls.length, 1);
  assert.equal(v.calls.length, 1);
  assert.equal(r.enriched.length, 2);
  assert.equal(r.ledger.totals.spent, 0.012);
  assert.equal(r.ledger.totals.cacheHits, 2);
  const cached = r.ledger.attempts.filter((x) => x.cached);
  assert.deepEqual(cached.map((x) => [x.kind, x.cost]), [['finder', 0], ['verifier', 0]]);
});

test('a re-run against the saved cache buys nothing', async () => {
  const path = tmp();
  const mk = () => ({ f: finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' }), v: verifier('v', 0.002, { 'ada@acme.example': 'valid' }) });
  const one = mk();
  const c1 = openCache(path);
  await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [one.f], verifier: one.v, cache: c1 });
  c1.save?.();
  assert.ok(existsSync(path));
  const two = mk();
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [two.f], verifier: two.v, cache: openCache(path) });
  assert.equal(two.f.calls.length, 0);
  assert.equal(two.v.calls.length, 0);
  assert.equal(r.ledger.totals.spent, 0);
  assert.equal(r.enriched[0].email, 'ada@acme.example');
});

test('a cached miss is not re-bought either', async () => {
  const path = tmp();
  const c1 = openCache(path);
  await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [finder('a', 0.01, {}, { billsOn: 'call' })], verifier: verifier('v', 0.002, {}), cache: c1 });
  c1.save?.();
  const f2 = finder('a', 0.01, {}, { billsOn: 'call' });
  const r = await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [f2], verifier: verifier('v', 0.002, {}), cache: openCache(path) });
  assert.equal(f2.calls.length, 0);
  assert.equal(r.ledger.attempts[0].outcome, 'miss');
  assert.equal(r.ledger.attempts[0].cached, true);
});

test('outages are never cached, so the next run retries', async () => {
  const cache = openCache(tmp());
  await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [finder('a', 0.01, { 'Ada Quill': new Error('HTTP 503') })], verifier: verifier('v', 0.002, {}), cache });
  const f2 = finder('a', 0.01, { 'Ada Quill': 'ada@acme.example' });
  await runWaterfall({ rows: [person('Ada', 'Quill')], finders: [f2], verifier: verifier('v', 0.002, { 'ada@acme.example': 'valid' }), cache });
  assert.equal(f2.calls.length, 1);
});

test('a missing cache file opens empty; a corrupt one is a loud error', async () => {
  const path = tmp();
  assert.equal(openCache(path).size(), 0);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path, '{not json');
  assert.throws(() => openCache(path), /cache file .* is not a verified-email-finder cache/);
});

test('each paid answer is on disk the moment it is bought, before save()', () => {
  const path = tmp();
  const c = openCache(path);
  c.set('finder:a:ada|quill|acme.example', { email: 'ada@acme.example' });
  const reopened = openCache(path);
  assert.deepEqual(reopened.get('finder:a:ada|quill|acme.example'), { email: 'ada@acme.example' });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8').split('\n')[0]), CACHE_MARKER);
});

test('a file that is not a verified-email-finder cache refuses: unrelated JSON, null, [], empty', () => {
  for (const body of ['{"name":"my-app","version":"1.0.0"}\n', 'null', '[]', '']) {
    const path = tmp();
    writeFileSync(path, body);
    assert.throws(() => openCache(path), /is not a verified-email-finder cache/, JSON.stringify(body));
    assert.equal(readFileSync(path, 'utf8'), body, 'and it is left untouched');
  }
});

test('a torn last line from a crash mid-write is ignored; earlier answers survive', () => {
  const path = tmp();
  const c = openCache(path);
  c.set('k1', { email: 'a@acme.example' });
  appendFileSync(path, '{"k":"k2","v":{"ema');
  const r = openCache(path);
  assert.deepEqual(r.get('k1'), { email: 'a@acme.example' });
  assert.equal(r.get('k2'), undefined);
});

test('fresh ignores old answers for reads but never deletes them from disk', () => {
  const path = tmp();
  openCache(path).set('old', { email: 'x@acme.example' });
  const f = openCache(path, { fresh: true });
  assert.equal(f.get('old'), undefined);
  f.set('new', { email: 'y@acme.example' });
  const r = openCache(path);
  assert.deepEqual(r.get('old'), { email: 'x@acme.example' }, 'a paid answer is never thrown away');
  assert.deepEqual(r.get('new'), { email: 'y@acme.example' });
});

test('two writers on one cache file never erase each other (no end-of-run rewrite from memory)', () => {
  const path = tmp();
  const c1 = openCache(path);
  const c2 = openCache(path);
  c1.set('a', { email: 'a@acme.example' });
  c2.set('b', { email: 'b@acme.example' });
  c1.save?.();
  c2.save?.();
  const r = openCache(path);
  assert.deepEqual(r.get('a'), { email: 'a@acme.example' });
  assert.deepEqual(r.get('b'), { email: 'b@acme.example' });
});

test('after a torn last line, the next append starts on a fresh line and two more runs still load', () => {
  const path = tmp();
  openCache(path).set('k1', { email: 'a@acme.example' });
  appendFileSync(path, '{"k":"k2","v":{"ema');
  openCache(path).set('k3', { email: 'c@acme.example' });
  const second = openCache(path);
  second.set('k4', { email: 'd@acme.example' });
  const third = openCache(path);
  assert.deepEqual(third.get('k1'), { email: 'a@acme.example' });
  assert.deepEqual(third.get('k3'), { email: 'c@acme.example' });
  assert.deepEqual(third.get('k4'), { email: 'd@acme.example' });
  assert.equal(third.corruptLines, 1, 'the torn fragment is counted, not fatal');
});

test('a corrupt line in the middle is skipped and reported, never fatal to every cached answer', () => {
  const path = tmp();
  writeFileSync(path, `${JSON.stringify(CACHE_MARKER)}\n{"k":"a","v":{"email":null}}\ngarbage here\n{"k":"b","v":{"email":"b@acme.example"}}\n`);
  const c = openCache(path);
  assert.deepEqual(c.get('b'), { email: 'b@acme.example' });
  assert.equal(c.corruptLines, 1);
});
