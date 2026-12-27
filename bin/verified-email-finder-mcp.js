#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { createServer } from '../src/mcp.js';

// The limits an agent works under are set here, by the person who starts the server.
function start() {
  const { values } = parseArgs({ options: { root: { type: 'string' }, cache: { type: 'string' }, 'max-cost': { type: 'string' }, prices: { type: 'string' }, 'allow-no-ceiling': { type: 'boolean' } } });
  for (const k of ['root', 'cache']) if (values[k] !== undefined && !values[k].trim()) throw new Error(`--${k} needs a value`);
  const limits = { root: values.root, cache: values.cache, allowNoCeiling: values['allow-no-ceiling'] };
  if (values['max-cost'] !== undefined) limits.maxCost = values['max-cost'].trim() ? Number(values['max-cost']) : NaN;
  if (values.prices !== undefined) {
    try { limits.prices = JSON.parse(readFileSync(values.prices, 'utf8')); } catch { throw new Error(`--prices ${values.prices} is not a readable JSON file`); }
  }
  return createServer(limits);
}

let server;
try { server = start(); } catch (e) {
  process.stderr.write(`refused: ${e.message}\n`);
  process.exit(2);
}
const rl = createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n');
    return;
  }
  const res = await server.handle(msg);
  if (res) process.stdout.write(JSON.stringify(res) + '\n');
});
