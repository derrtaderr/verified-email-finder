// The only file that knows provider names. The engine sees bound adapters by kind.
import leadmagic from './leadmagic.js';
import prospeo from './prospeo.js';
import hunter from './hunter.js';
import apollo from './apollo.js';
import millionverifier from './millionverifier.js';
import hubspot from './hubspot.js';

export const ADAPTERS = { leadmagic, prospeo, hunter, apollo, millionverifier, hubspot };

export function bindAdapter(def, { key, transport, price }) {
  const ctx = { key, transport };
  const finalPrice = price ?? def.price;
  if (typeof finalPrice !== 'number' || !Number.isFinite(finalPrice) || finalPrice < 0) {
    throw new TypeError(`price for "${def.name}" must be a finite number >= 0`);
  }
  const bound = { name: def.name, kind: def.kind, price: finalPrice, billsOn: def.billsOn };
  if (def.find) bound.find = (p) => def.find(p, ctx);
  if (def.verify) bound.verify = (e) => def.verify(e, ctx);
  if (def.lookup) bound.lookup = (p) => def.lookup(p, ctx);
  return bound;
}
