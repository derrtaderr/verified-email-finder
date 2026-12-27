import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.js';

// Runs the command with exactly these arguments ("in.csv" becomes the path of the given list).
export async function runArgs(csvText, args) {
  const d = mkdtempSync(join(tmpdir(), 'vef-raw-'));
  writeFileSync(join(d, 'in.csv'), csvText);
  let err = '';
  const code = await main(args.map((a) => (a === 'in.csv' ? join(d, a) : a)), { env: {}, stdout: { write() {} }, stderr: { write: (s) => { err += s; } } });
  return { code, err };
}
