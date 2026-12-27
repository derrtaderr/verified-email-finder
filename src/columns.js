// Which user column feeds each input. Export tools (Clay, Apollo, Sales Navigator exports) name them
// differently, so headers match after normalizing: lowercase, runs of anything not a letter or digit
// become one underscore. Earlier names win when two columns match.
export const ACCEPTED = {
  first_name: ['first_name', 'First Name', 'firstname', 'first', 'given_name'],
  last_name: ['last_name', 'Last Name', 'lastname', 'last', 'surname', 'family_name'],
  domain: ['domain', 'Company Domain', 'Website', 'Company Website', 'company_url', 'website_url'],
  email: ['email', 'Email Address', 'Work Email', 'Business Email'],
};
export const REQUIRED = ['first_name', 'last_name', 'domain'];

export const normalizeHeader = (h) => String(h).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

// -> { first_name: index | -1, last_name, domain, email }
export function mapColumns(header) {
  const norm = header.map(normalizeHeader);
  const at = {};
  for (const [field, names] of Object.entries(ACCEPTED)) {
    at[field] = -1;
    for (const name of names) {
      const j = norm.indexOf(normalizeHeader(name));
      if (j >= 0) { at[field] = j; break; }
    }
  }
  return at;
}

// Every column matching a field's names, in priority order (the first is the one used).
export function allMatches(header, field) {
  const norm = header.map(normalizeHeader);
  const seen = [];
  for (const name of ACCEPTED[field]) {
    norm.forEach((n, j) => { if (n === normalizeHeader(name) && !seen.includes(j)) seen.push(j); });
  }
  return seen;
}

// Other columns that hold addresses: any column whose header contains "email" (Contact Email,
// Personal Email) with at least one cell holding an @, besides the mapped one. A column such as
// Email Opt Out holds no @ and is not counted.
// A header naming somebody else or a shared inbox (Owner Email, SDR Email, Company Email) is never
// the lead's own address, so it is reported apart and never read as the lead's email.
const OTHER_PERSON = /(^|_)(owner|manager|rep|sender|assignee|assigned|creator|created|modified|referrer|referred|ae|sdr|bdr|csm|executive|supervisor|boss|assistant|company|office|general|support|billing)(_|$)/;
function emailColumns(header, records, used) {
  return header.map((h, j) => j).filter((j) => j !== used && /(^|_)e_?mail(_|$)/.test(normalizeHeader(header[j]))
    && records.some((r) => String(r[j] ?? '').includes('@')));
}
const isOtherPerson = (h) => OTHER_PERSON.test(normalizeHeader(h));
export const extraEmailColumns = (header, records, used) => emailColumns(header, records, used).filter((j) => !isOtherPerson(header[j]));
export const otherPeopleEmailColumns = (header, records, used) => emailColumns(header, records, used).filter((j) => isOtherPerson(header[j]));

export function missingColumnsMessage(csvLabel, header, absent) {
  const lines = [`${csvLabel} is missing column(s): ${absent.join(', ')}`];
  lines.push(`  columns found: ${header.length ? header.join(', ') : '(none)'}`);
  for (const f of absent) lines.push(`  ${f} accepts: ${ACCEPTED[f].join(', ')} (any case or spacing)`);
  return lines.join('\n');
}
