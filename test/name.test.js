import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USAGE } from '../src/cli.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const NAME = 'verified-email-finder';
const OLD = ['water', 'fall'].join('');

test('package, commands and usage carry the name that says what you get', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, NAME);
  assert.deepEqual(Object.keys(pkg.bin), [NAME, `${NAME}-mcp`]);
  for (const f of Object.values(pkg.bin)) assert.ok(existsSync(join(root, f)), f);
  assert.ok(USAGE.startsWith(`${NAME} enrich <leads.csv>`));
});

test('the old name is gone, apart from the industry term for the technique', () => {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(join(root, f)));
  const hits = files.flatMap((f) => (f.includes(OLD) ? [f] : [])
    .concat(readFileSync(join(root, f), 'utf8').replaceAll(`enrichment ${OLD}`, '').split('\n').flatMap((l, i) => (new RegExp(`\\b${OLD}\\b|${OLD.toUpperCase()}_`).test(l) ? [`${f}:${i + 1}`] : []))));
  assert.deepEqual(hits, []);
});
