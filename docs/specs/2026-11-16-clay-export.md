# Spec: a real Clay export works

Status: spec, written before the code (2026-11-16), updated in the same commit as anything it
states. Base commit `146119d`. SPEC.md stays the design of record; this file scopes one set of
fixes. The IDs (N1, F1 and so on) are the ones the tests and commits cite.

## Why

A real Clay-exported CSV quietly lost people. Placeholder emails skipped rows, padded names
poisoned the cache, an outage row pointed at the wrong recovery, and Clay's headers were refused.
Separately, the locks and the MCP result had gaps a careful operator would hit.

## Scope

| ID | Problem | Fix |
|---|---|---|
| N4 | `N/A`, `-`, `null` in the email cell counted as an existing email, so the row was skipped | An email cell counts as an address only if it contains `@`. Anything else (`N/A`, `-`, `null`, `none`, `TBD`, blank) is a placeholder: the row is enriched, and the CRM is not asked about the placeholder |
| N5 | Names went to providers untrimmed while the cache key was trimmed, so a padded cell cached a miss served to a clean row | The engine trims first and last name once; the providers, the CRM and the cache key all see the trimmed value. Output files keep the user's cells |
| N6 | A row where every finder errored read `no-verified-address` | Reason `finders-unavailable` when no finder gave an answer for the row (each errored, or was dropped for a bad key), with a summary line advising a re-run |
| F2 | A finder hit the verifier could not judge (it errored) read `no-verified-address` and was counted as wasted | Reason `verifier-unavailable`, with a summary line advising a re-run (the answer is cached). Only real verdicts count as wasted |
| NI-6 | Clay headers (`First Name`, `Company Domain`) were refused with no mapping and no columns list | Headers match after normalizing (lowercase, runs of non-alphanumerics become `_`) against an alias list per field. The refusal lists the columns found and the names each needed column accepts. The found address is written into the mapped email column |
| F3 | A blank `Email` beside a filled `Work Email` bought the person silently; nothing named the column read | See "More than one email column" below |
| N7, F1, F10 | The MCP result omitted degraded states, so an agent could report a partial run as done | The body carries `complete`, `degraded`, `warnings`, `run` and `columns`; any outage makes `complete` false; a parity test fails if the CLI summary gains a state with no MCP line; the tool descriptions explain the fields |
| N1 | Stale-lock race: two holders after a crash | Breaking a stale lock is serialized by a second `wx` file (`<lock>.break`); inside it the lock is re-read and removed only if it is still the same stale holder |
| F5 | An empty break file (a kill between create and write) refused forever with no advice | After a second it refuses with its path and "if no verified-email-finder run is active, delete it", like a dead-pid break file |
| F6 | A racing run could read a lock or journal mid-write and be told to delete or overwrite a live run's file | A half-written lock is re-read for up to 200 ms; the out-dir lock is taken before the out dir's files are inspected |
| N2 | A throw after the lock was taken leaked it in the MCP server | prepare releases its locks on a throw; execute and the MCP call release in `finally` |
| N3 | The out dir had no lock | Every run (dry or real) takes `<out>/.verified-email-finder-out.lock`; a second run on the same `--out` refuses at start |
| F4 | A lock whose pid was reused after a reboot refused forever with only "wait for it" | Every in-use refusal names the lock file and says to delete it if no verified-email-finder run is active |
| F9 | A CSV path that is a directory crashed (EISDIR, exit 1) | Refusal `cannot read ... (it is a directory)`, exit 2 |

## Design decisions

- The placeholder discriminator is the `@`, not a list of placeholder words. A list misses the next
  spelling; a cell without `@` cannot be an address. A cell with `@` that is malformed still counts
  as the user's (it is theirs to fix; `--refind` overrides).
- Header aliases (after normalization):
  - `first_name`: first_name, firstname, first, given_name
  - `last_name`: last_name, lastname, last, surname, family_name
  - `domain`: domain, company_domain, website, company_website, company_url, website_url
  - `email`: email, email_address, work_email, business_email
  Earlier aliases win when two columns match, then the leftmost; a warning names the one used and
  the ones ignored. `Email Opt Out` and similar do not match.
- More than one email column. An address in any column that holds addresses (the mapped one, or
  any other whose header contains `email` and has at least one cell with `@`, such as
  `Work Email` or `Contact Email`) counts as the person's existing address. The argument: the cost
  of the other choice is paying for a person the user already has an address for, silently, and
  that is the exact failure this tool exists to prevent; the cost of this choice is a skipped row
  the user can re-open with `--refind`, after a warning that names both columns. The summary and the
  dry run name the column read as email (`email column`), the found address is written into the
  mapped column, and a warning names every other column holding addresses. Over MCP these are
  `warnings` (so `complete` is false) and `columns: { email, alsoHoldingEmail }`.
- `finders-unavailable` and `verifier-unavailable` are decided per row. A row with an address the
  verifier never judged reads `verifier-unavailable` even if another address was rejected, because
  the unjudged one may be valid.
- Breaking a stale lock uses a serializing break file plus a re-read, not a rename-aside: with three
  runs racing, a rename-aside can move a live run's fresh lock, a break file cannot.
- The repo is ES modules (`"type": "module"`), zero dependencies; the fixes follow that.
- Money rules unchanged: the ceiling, cache, suppression and ledger code paths are not altered
  beyond trimming the person, clearing a placeholder email, reading another email column, and not
  counting an unjudged answer as wasted.

## Prior art (checked 2026-11-16)

main had 2 commits (`146119d`). `src/` had no placeholder handling and no `First Name` mapping.
Baseline `npm test` = 138 pass, 0 fail, exit 0.

## Gates

- `npm test` (`node --test test/*.test.js`), exit 0.
- `npm run demo` and `npm run demo:dry` print exactly the README blocks (held by `test/demo.test.js`).
- A Clay-shaped synthetic fixture (`test/fixtures/clay-export.csv`) proves every row lands in the
  right state end to end with `--replay`.
