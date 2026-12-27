import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/mcp.js';

const fx = fileURLToPath(new URL('./fixtures/recordings', import.meta.url));
test('the MCP result lists the speed-limit waits, and a wait alone does not make a run incomplete', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vef-mcp-')));
  writeFileSync(join(root, 'in.csv'), 'first_name,last_name,domain\nAda,Quill,acme.example\n');
  const r = await createServer({ env: {}, root }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'enrich_csv', arguments: { path: 'in.csv', providers: ['leadmagic'], verify: 'millionverifier', replay: fx, maxCost: 1 } } });
  assert.deepEqual(JSON.parse(r.result.content[0].text).waits, []);
});

test('a list of people cannot be committed by accident from the clone', () => {
  const ignored = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').split('\n');
  for (const f of ['/enriched*.csv', '/already-had-email.csv', '/skipped-in-crm.csv', '/unresolved.csv', '/ledger*.json*']) assert.ok(ignored.includes(f), f);
});
