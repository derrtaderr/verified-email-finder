import { httpError, field, ok } from './http.js';

// Built against LeadMagic's email-finder endpoint and checked on a live account (2026-12-26).
export default {
  name: 'leadmagic', kind: 'finder', envKey: 'LEADMAGIC_API_KEY', price: 0.01, billsOn: 'hit',
  async find(p, { key, transport }) {
    const res = await transport({
      method: 'POST', url: 'https://api.leadmagic.io/v1/people/email-finder',
      headers: { 'X-API-Key': key },
      body: { first_name: p.first_name, last_name: p.last_name, domain: p.domain },
    });
    if (!ok(res)) throw httpError('leadmagic', res);
    return { email: field('leadmagic', res.body, 'email') || null };
  },
};
