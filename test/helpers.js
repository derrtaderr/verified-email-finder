// Test-only in-memory adapters. They record calls so tests can assert what was (not) bought.

export function finder(name, price, answers, { billsOn = 'hit' } = {}) {
  const calls = [];
  return {
    name, kind: 'finder', price, billsOn, calls,
    async find(p) {
      calls.push(p);
      const a = answers[`${p.first_name} ${p.last_name}`];
      if (a instanceof Error) throw a;
      return { email: a ?? null };
    },
  };
}

export function verifier(name, price, verdicts) {
  const calls = [];
  return {
    name, kind: 'verifier', price, billsOn: 'call', calls,
    async verify(email) {
      calls.push(email);
      const v = verdicts[email];
      if (v instanceof Error) throw v;
      return { status: v ?? 'unknown' };
    },
  };
}

export function crm(name, present) {
  const calls = [];
  return {
    name, kind: 'crm', price: 0, billsOn: 'call', calls,
    async lookup(p) {
      calls.push(p);
      const hit = present[`${p.first_name} ${p.last_name}`];
      if (hit instanceof Error) throw hit;
      return hit ? { present: true, id: hit } : { present: false };
    },
  };
}

export const person = (first, last, domain = 'acme.example') => ({ first_name: first, last_name: last, domain });
