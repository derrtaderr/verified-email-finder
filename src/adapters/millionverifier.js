import { httpError, ok } from './http.js';

const MAP = { ok: 'valid', catch_all: 'catch-all', unknown: 'unknown', invalid: 'invalid', disposable: 'invalid' };

export default {
  name: 'millionverifier', kind: 'verifier', envKey: 'MILLIONVERIFIER_API_KEY', price: 0.0008, billsOn: 'call',
  async verify(email, { key, transport }) {
    const q = new URLSearchParams({ api: key, email, timeout: '10' });
    const res = await transport({ method: 'GET', url: `https://api.millionverifier.com/api/v3/?${q}` });
    if (!ok(res)) throw httpError('millionverifier', res);
    if (res.body?.error) throw new Error(`millionverifier: ${res.body.error}`);
    const status = MAP[res.body?.result];
    // "error" or anything unrecognised is an outage: thrown, so it is never cached as a verdict.
    if (!status) throw new Error(`millionverifier: result ${JSON.stringify(res.body?.result ?? null)} is not a verdict`);
    return { status };
  },
};
