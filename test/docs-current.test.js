import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUTPUTS } from '../src/run.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(join(root, f), 'utf8');

test('README, SPEC and the flow name every file a run writes', () => {
  for (const doc of ['README.md', 'SPEC.md', '.vibecodepm/flow.md']) {
    for (const f of OUTPUTS) assert.ok(read(doc).includes(f), `${doc} does not name ${f}`);
  }
});

test('README opens with what the reader gets, before how it works', () => {
  assert.match(read('README.md').split('\n').slice(0, 4).join('\n'), /You have a list of people and no emails/);
});
