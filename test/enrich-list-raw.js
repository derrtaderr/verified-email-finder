import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.js';

// Runs the command with exactly these arguments ("in.csv" becomes the path of the given list).
export async function runArgs(csvText, args) {
  const d = mkdtempSync(join(tmpdir(), 'vef-raw-'));
  writeFileSync(join(d, 'in.csv'), csvText);
  let err = '';
  // Without its own folders a run writes to the current one, which here is the repo.
  const own = args.includes('--out') ? [] : ['--out', join(d, 'out'), '--cache', join(d, 'cache.json')];
  const code = await main([...args.map((a) => (a === 'in.csv' ? join(d, a) : a)), ...own], { env: {}, stdout: { write() {} }, stderr: { write: (s) => { err += s; } } });
  return { code, err };
}
