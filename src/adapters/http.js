export function httpError(name, res) {
  const detail = typeof res.body === 'object' && res.body
    ? res.body.error_code || res.body.message || res.body.error || JSON.stringify(res.body)
    : String(res.body).slice(0, 200);
  return Object.assign(new Error(`${name}: HTTP ${res.status} ${detail}`.trim()), { status: res.status });
}
// The field the answer must have. Without it the provider has changed its answer, which is an outage
// to report, never a "not found" to cache.
export function field(name, holder, key) {
  if (!holder || typeof holder !== 'object' || !(key in holder)) throw new Error(`${name}: unexpected answer (no "${key}" in it); its API may have changed`);
  return holder[key];
}
export const ok = (res) => res.status >= 200 && res.status < 300;
