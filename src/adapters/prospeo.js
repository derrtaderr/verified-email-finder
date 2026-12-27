import { httpError, ok } from './http.js';

// Prospeo enrich-person. NO_MATCH is a miss (no charge); any other error is an outage.
export default {
  name: 'prospeo', kind: 'finder', envKey: 'PROSPEO_API_KEY', price: 0.01, billsOn: 'hit',
  async find(p, { key, transport }) {
    const res = await transport({
      method: 'POST', url: 'https://api.prospeo.io/enrich-person',
      headers: { 'X-KEY': key },
      body: { data: { first_name: p.first_name, last_name: p.last_name, company_website: p.domain }, only_verified_email: false },
    });
    if (res.body?.error_code === 'NO_MATCH') return { email: null };
    // Prospeo reports a wrong key as HTTP 400, so it is named as the auth failure it is.
    if (res.body?.error_code === 'INVALID_API_KEY') throw httpError('prospeo', { ...res, status: 401 });
    if (!ok(res) || res.body?.error) throw httpError('prospeo', res);
    return { email: res.body?.person?.email || null };
  },
};
