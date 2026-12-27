import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';
import { parseCsvTable } from '../src/csv.js';

// Runs the command on one CSV against the recorded providers and reads back what it wrote.
const objects = ({ header, records }) => records.map((r) => Object.fromEntries(header.map((h, j) => [h, r[j]])));
const fx = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
export async function enrichList(csvText) {
  const d = mkdtempSync(join(tmpdir(), 'vef-list-'));
  writeFileSync(join(d, 'in.csv'), csvText);
  let out = '';
  let err = '';
  const code = await main(['enrich', join(d, 'in.csv'), '--providers', 'leadmagic', '--verify', 'millionverifier', '--replay', fx('recordings'),
    '--out', d, '--cache', join(d, 'cache.json'), '--max-cost', '1'], { env: {}, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err, csv: (f) => objects(parseCsvTable(readFileSync(join(d, f), 'utf8'))), ledger: () => JSON.parse(readFileSync(join(d, 'ledger.json'), 'utf8')) };
}
