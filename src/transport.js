// Two transports with one shape: request {method, url, headers?, body?} -> {status, body}.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function liveTransport({ timeoutMs = 20000 } = {}) {
  return async ({ method, url, headers = {}, body }) => {
    const res = await fetch(url, {
      method,
      headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* keep text */ }
    return { status: res.status, body: parsed };
  };
}

// Canonical JSON so recorded and live bodies match regardless of key order.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
  : JSON.stringify(v ?? null));
const sig = ({ method, url, body }) => `${method} ${url} ${canon(body ?? null)}`;

// Replays recorded responses from every *.json file in a directory. Keys are the literal REDACTED.
export function replayTransport(dir) {
  const table = new Map();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    for (const rec of JSON.parse(readFileSync(join(dir, file), 'utf8'))) table.set(sig(rec.request), rec.response);
  }
  // VERIFIED_EMAIL_FINDER_REPLAY_DELAY_MS simulates network latency, so interrupts can be rehearsed keylessly.
  const delay = Number(process.env.VERIFIED_EMAIL_FINDER_REPLAY_DELAY_MS) || 0;
  return async (req) => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const rec = table.get(sig(req));
    if (!rec) throw new Error(`replay: no recording for ${req.method} ${req.url}`);
    if (rec.networkError) throw new Error(`network error: ${rec.networkError}`);
    return { status: rec.status, body: rec.body };
  };
}

export const REPLAY_KEY = 'REDACTED';
