// One company, one domain string: lowercase, no scheme, no www., no port, path or trailing dot.
export function normalizeDomain(raw) {
  let d = String(raw ?? '').trim().toLowerCase();
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  d = d.replace(/^[^@/]*@/, ''); // user@host forms
  d = d.split(/[/?#]/, 1)[0];
  d = d.replace(/:\d+$/, '');
  d = d.replace(/\.+$/, '');
  d = d.replace(/^www\./, '');
  return d;
}
