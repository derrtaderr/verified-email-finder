import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bindAdapter, ADAPTERS } from '../src/adapters/index.js';
import { prepare, Refusal } from '../src/run.js';

// Error text goes into ledger.json, which people share in issues, so a key must never be in it.
const KEY = 'secret/KEY+123';
test('an error that repeats the key has it removed, plain or URL-encoded, and keeps its status', async () => {
  for (const [name, call] of [['leadmagic', 'find'], ['hunter', 'find'], ['apollo', 'find'], ['millionverifier', 'verify'], ['hubspot', 'lookup']]) {
    const a = bindAdapter(ADAPTERS[name], { key: KEY, transport: async () => { throw Object.assign(new Error(`bad ${KEY} and ${encodeURIComponent(KEY)}`), { status: 401 }); } });
    await assert.rejects(a[call](call === 'verify' ? 'a@acme.example' : { first_name: 'A', last_name: 'B', domain: 'acme.example' }), (e) => {
      assert.equal(e.message, 'bad <key> and <key>', name);
      assert.equal(e.status, 401);
      return true;
    });
  }
});

test('a key with a line break or a space refuses at start, without printing it', () => {
  const d = mkdtempSync(join(tmpdir(), 'vef-key-'));
  writeFileSync(join(d, 'in.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  assert.throws(() => prepare({ csv: join(d, 'in.csv'), providers: 'hunter', verify: 'millionverifier', maxCost: '1', out: d, cache: join(d, 'c.json') }, { HUNTER_API_KEY: 'SECRET1\nSECRET2', MILLIONVERIFIER_API_KEY: 'k' }),
    (e) => e instanceof Refusal && /HUNTER_API_KEY holds a space or a line break; paste it again/.test(e.message) && !/SECRET/.test(e.message));
});
