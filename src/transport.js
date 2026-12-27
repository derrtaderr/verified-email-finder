// Two transports with one shape: request {method, url, headers?, body?} -> {status, body}.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Speed limits. Hunter answers 403 for its speed limit and 429 when the credits are gone; the others
// answer 429 for speed. A refused call is never charged, so waiting and asking again is safe.
const MAX_WAITS = 3;
const MAX_WAIT_MS = 65_000; // a limit that resets later than this is a daily one
const isSpeedLimit = (status, text) => (status === 429 && !/usage limit/i.test(text)) || (status === 403 && /rate limit/i.test(text));
function waitMs(headers, tries, now) {
  const after = Number(headers.get('retry-after') ?? NaN);
  const reset = Number(headers.get('ratelimit-reset') ?? NaN);
  // ratelimit-reset is a number of seconds, or (LeadMagic) the clock time in seconds.
  const seconds = Number.isFinite(after) ? after
    : Number.isFinite(reset) ? (reset > 1e9 ? (reset * 1000 > now ? reset - now / 1000 : 2) : reset)
    : 2 ** (tries + 1);
  return Math.ceil(Math.max(0, seconds) * 1000) + 250;
}

// Sleeps, or wakes at once when the run is stopped.
const napUntil = (ms, signal) => new Promise((done) => {
  if (signal?.aborted) return done();
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); done(); }, { once: true });
});

export function liveTransport({ timeoutMs = 20000, fetch: send = fetch, sleep = napUntil, signal, now = Date.now, notify = () => {} } = {}) {
  return async ({ method, url, headers = {}, body }) => {
    for (let tries = 0; ; tries++) {
      const res = await send(url, {
        method,
        headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual', // following one would hand the key and the person to another host
      });
      const text = await res.text();
      const wait = !signal?.aborted && tries < MAX_WAITS && isSpeedLimit(res.status, text) ? waitMs(res.headers, tries, now()) : Infinity;
      if (wait <= MAX_WAIT_MS) {
        notify(`waiting ${Math.ceil(wait / 1000)}s for the ${new URL(url).host} speed limit`);
        await sleep(wait, signal);
        if (!signal?.aborted) continue; // stopped: the refused call is the answer
      }
      let parsed = text;
      try { parsed = JSON.parse(text); } catch { /* keep text */ }
      return { status: res.status, body: parsed };
    }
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
    // Named, never quoted: a parse error would print the start of the file.
    try {
      for (const rec of JSON.parse(readFileSync(join(dir, file), 'utf8'))) table.set(sig(rec.request), rec.response);
    } catch { throw new Error(`${file} is not a recordings file (a JSON list of request and response)`); }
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
