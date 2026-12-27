import { httpError, field, ok } from './http.js';

export default {
  name: 'hunter', kind: 'finder', envKey: 'HUNTER_API_KEY', price: 0.03, billsOn: 'hit',
  async find(p, { key, transport }) {
    const q = new URLSearchParams({ domain: p.domain, first_name: p.first_name, last_name: p.last_name, api_key: key });
    const res = await transport({ method: 'GET', url: `https://api.hunter.io/v2/email-finder?${q}` });
    // Hunter's 429 means the plan's credits are used up (its speed limit is a 403).
    if (res.status === 429) throw httpError('hunter', { ...res, status: 402 });
    if (res.status === 403 && /rate limit/i.test(JSON.stringify(res.body ?? ''))) throw httpError('hunter', { ...res, status: 429 });
    if (!ok(res)) throw httpError('hunter', res);
    return { email: field('hunter', res.body?.data, 'email') || null };
  },
};
