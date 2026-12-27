import { httpError, ok } from './http.js';

// Built against LeadMagic's documented email-finder endpoint; verified only on recorded fixtures.
export default {
  name: 'leadmagic', kind: 'finder', envKey: 'LEADMAGIC_API_KEY', price: 0.01, billsOn: 'hit',
  async find(p, { key, transport }) {
    const res = await transport({
      method: 'POST', url: 'https://api.leadmagic.io/v1/people/email-finder',
      headers: { 'X-API-Key': key },
      body: { first_name: p.first_name, last_name: p.last_name, domain: p.domain },
    });
    if (!ok(res)) throw httpError('leadmagic', res);
    return { email: res.body?.email || null };
  },
};
