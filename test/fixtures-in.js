import { cpSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The MCP server reads only inside its root, so its tests use a copy of the fixtures in there.
export function fixturesIn(root) {
  const dir = mkdtempSync(join(root, 'vef-fixtures-'));
  cpSync(fileURLToPath(new URL('./fixtures', import.meta.url)), dir, { recursive: true });
  return (p) => join(dir, p);
}
