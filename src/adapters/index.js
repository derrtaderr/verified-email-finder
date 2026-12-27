// The only file that knows provider names. The engine sees bound adapters by kind.
import leadmagic from './leadmagic.js';
import hunter from './hunter.js';
import apollo from './apollo.js';
import millionverifier from './millionverifier.js';
import hubspot from './hubspot.js';

export const ADAPTERS = { leadmagic, hunter, apollo, millionverifier, hubspot };

// Error text is written to the ledger, so the key is taken out of it here, in one place.
const withoutKey = (key, call) => async (input) => {
  try { return await call(input); } catch (e) {
    let message = String(e?.message ?? e);
    for (const k of [key, encodeURIComponent(key ?? '')]) if (k) message = message.replaceAll(k, '<key>');
    message = message.slice(0, 300); // cut only once the key is out, or part of it could be left
    throw Object.assign(new Error(message), e?.status ? { status: e.status } : {});
  }
};

export function bindAdapter(def, { key, transport, price }) {
  const ctx = { key, transport };
  const finalPrice = price ?? def.price;
  if (typeof finalPrice !== 'number' || !Number.isFinite(finalPrice) || finalPrice < 0) {
    throw new TypeError(`price for "${def.name}" must be a finite number >= 0`);
  }
  const bound = { name: def.name, kind: def.kind, price: finalPrice, billsOn: def.billsOn };
  if (def.find) bound.find = withoutKey(key, (p) => def.find(p, ctx));
  if (def.verify) bound.verify = withoutKey(key, (e) => def.verify(e, ctx));
  if (def.lookup) bound.lookup = withoutKey(key, (p) => def.lookup(p, ctx));
  return bound;
}
