import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SKIP = new Set(['.git', 'node_modules', 'out', '.verified-email-finder']);
function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p); else yield p;
  }
}
// Spelled in pieces so this file does not trip its own scan.
const FORBIDDEN = [['life', '_os'], ['/wee', 'kly'], ['gtm-', 'loops'], ['artifact-', 'slates'], ['build-', 'lanes'], ['orches', 'trator'],
  // Internal process words: a public reader has no review record or work queue to look up.
  ['review ', 'pass'], ['PR ', '#1'], ['fix ', 'wave'], ['the row ', 'says'], ['queue ', 'row']].map((x) => x.join(''));

test('the repo is safe to make public: no private workspace references', () => {
  assert.ok(!existsSync(join(root, 'WIRING.md')), 'WIRING.md belongs in the build report, not the repo');
  for (const file of walk(root)) {
    if (!statSync(file).isFile() || statSync(file).size > 2_000_000) continue;
    const text = readFileSync(file, 'utf8');
    for (const word of FORBIDDEN) assert.ok(!text.includes(word), `${relative(root, file)} mentions "${word}"`);
  }
});

test('the ship-check contract files say they are current', () => {
  for (const f of ['.vibecodepm/flow.md', '.vibecodepm/metrics.md']) {
    const fm = readFileSync(join(root, f), 'utf8').split('---')[1] ?? '';
    assert.match(fm, /^status: current$/m, f);
  }
});

// F11: the docs say which column the found address is written to (an export's Work Email, not only
// "email"), and the flow names both locks.
test('README and flow say the found address goes into the mapped email column, and flow names the out-dir lock', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const flow = readFileSync(join(root, '.vibecodepm/flow.md'), 'utf8');
  assert.doesNotMatch(readme, /only `email`,\s*`email_source`/);
  assert.match(readme, /your email column \(`email`, or the export's `Email`, `Work Email`/);
  assert.match(flow, /^4\. .*the address in the mapped email column/m);
  assert.match(flow, /removed a stale out dir lock/);
});
