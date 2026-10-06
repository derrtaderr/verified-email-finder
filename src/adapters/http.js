export function httpError(name, res) {
  const detail = typeof res.body === 'object' && res.body
    ? res.body.error_code || res.body.message || res.body.error || JSON.stringify(res.body)
    : String(res.body).slice(0, 200);
  return Object.assign(new Error(`${name}: HTTP ${res.status} ${detail}`.trim()), { status: res.status });
}
export const ok = (res) => res.status >= 200 && res.status < 300;
