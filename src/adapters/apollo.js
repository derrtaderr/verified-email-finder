import { httpError, field, ok } from './http.js';

// Apollo returns a placeholder address for locked emails; that is a miss, never a claim.
const LOCKED = /^email_not_unlocked@/i;

export default {
  name: 'apollo', kind: 'finder', envKey: 'APOLLO_API_KEY', price: 0.02, billsOn: 'hit',
  async find(p, { key, transport }) {
    const res = await transport({
      method: 'POST', url: 'https://api.apollo.io/api/v1/people/match',
      headers: { 'X-Api-Key': key },
      body: { first_name: p.first_name, last_name: p.last_name, domain: p.domain },
    });
    if (!ok(res)) throw httpError('apollo', res);
    const person = field('apollo', res.body, 'person');
    const email = person ? field('apollo', person, 'email') || null : null;
    return { email: email && !LOCKED.test(email) ? email : null };
  },
};
