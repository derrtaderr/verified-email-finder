#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { createServer } from '../src/mcp.js';

const i = process.argv.indexOf('--root');
const server = createServer({ root: i > 0 ? process.argv[i + 1] : undefined });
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
