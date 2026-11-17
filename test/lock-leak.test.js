import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, cpSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/mcp.js';
import { prepare, execute } from '../src/run.js';

// N2: anything that throws after the lock is taken must release it, or the MCP server is locked
// out of that cache until restart.
const TMPROOT = realpathSync(tmpdir());
const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const call = (s, id, args) => s.handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'enrich_csv', arguments: args } });

test('MCP: a throw after the lock is taken releases it; the next call on that cache runs', async () => {
  const d = mkdtempSync(join(TMPROOT, 'wf-leak-'));
  const broken = join(d, 'broken-recordings');
  cpSync(fx('recordings'), broken, { recursive: true });
  writeFileSync(join(broken, 'zz-bad.json'), '{ not json');
  const s = createServer({ env: {}, root: TMPROOT });
  const base = { path: fx('leads.csv'), providers: ['leadmagic'], verify: 'millionverifier', outDir: join(d, 'out'), cache: join(d, 'cache.json'), maxCost: 1 };
  const first = await call(s, 1, { ...base, replay: broken });
  assert.ok(first.error || first.result?.isError, 'the broken recordings fail the call');
  assert.ok(!existsSync(join(d, 'cache.json.lock')), 'the cache lock was released');
  const second = await call(s, 2, { ...base, replay: fx('recordings') });
  assert.equal(second.result?.isError, false, JSON.stringify(second));
});

test('execute: a throw before the engine starts still releases the lock', async () => {
  const d = mkdtempSync(join(tmpdir(), 'wf-leak-'));
  const cache = join(d, 'cache.json');
  const p = prepare({ csv: fx('leads.csv'), providers: 'leadmagic', verify: 'millionverifier', replay: fx('recordings'), out: join(d, 'out'), cache, maxCost: '1' }, {});
  assert.ok(existsSync(`${cache}.lock`));
  rmSync(join(d, 'out'), { recursive: true, force: true });
  writeFileSync(join(d, 'out'), 'now a file');
  await assert.rejects(execute(p));
  assert.ok(!existsSync(`${cache}.lock`), 'the cache lock was released');
});
