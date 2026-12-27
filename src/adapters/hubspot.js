import { httpError, field, ok } from './http.js';

const eq = (propertyName, value) => ({ propertyName, operator: 'EQ', value });

// Read-only contact search.
export default {
  name: 'hubspot', kind: 'crm', envKey: 'HUBSPOT_ACCESS_TOKEN', price: 0, billsOn: 'call',
  async lookup(p, { key, transport }) {
    // filterGroups are ORed: by name + email domain always, and also by email when the row has one,
    // so a stale sheet email cannot hide a contact who is in the CRM under their name.
    const byName = { filters: [eq('firstname', p.first_name), eq('lastname', p.last_name), eq('hs_email_domain', p.domain)] };
    const email = String(p.email ?? '').trim().toLowerCase();
    const filterGroups = email ? [{ filters: [eq('email', email)] }, byName] : [byName];
    const res = await transport({
      method: 'POST', url: 'https://api.hubapi.com/crm/v3/objects/contacts/search',
      headers: { authorization: `Bearer ${key}` },
      body: { filterGroups, properties: ['email'], limit: 1 },
    });
    if (!ok(res)) throw httpError('hubspot', res);
    const results = field('hubspot', res.body, 'results');
    if (!Array.isArray(results)) throw new Error('hubspot: unexpected answer ("results" is not a list); its API may have changed');
    const hit = results[0];
    return hit ? { present: true, id: String(hit.id) } : { present: false };
  },
};
