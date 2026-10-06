import { httpError, ok } from './http.js';

export default {
  name: 'hunter', kind: 'finder', envKey: 'HUNTER_API_KEY', price: 0.03, billsOn: 'hit',
  async find(p, { key, transport }) {
    const q = new URLSearchParams({ domain: p.domain, first_name: p.first_name, last_name: p.last_name, api_key: key });
    const res = await transport({ method: 'GET', url: `https://api.hunter.io/v2/email-finder?${q}` });
    if (!ok(res)) throw httpError('hunter', res);
    return { email: res.body?.data?.email || null };
  },
};
