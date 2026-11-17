# Spec: a real Clay export works (fix wave after review pass 3)

Status: spec, written before the code (2026-11-16). Base commit `146119d`. SPEC.md stays the design
of record; this file scopes one fix wave and is updated in the same commit as anything it states.

## Why

A real Clay-exported CSV quietly loses people: placeholder emails skip rows, padded names poison the
cache, an all-outage row points at the wrong recovery, and Clay's headers are refused. Separately,
the lock and the MCP result still have gaps a careful operator would hit.

## Scope (findings from review pass 3)

| ID | Finding | Fix |
|---|---|---|
| N4 | `N/A`, `-`, `null` in the email cell count as an existing email; the row is skipped | An email cell counts as an address only if it contains `@`. Anything else (`N/A`, `-`, `null`, `none`, `TBD`, blank) is a placeholder: the row is enriched, and the CRM is not asked about the placeholder |
| N5 | Names are sent to providers untrimmed while the cache key is trimmed, so a padded cell caches a miss served to a clean row | The engine trims first and last name once; the providers, the CRM and the cache key all see the trimmed value. Output files keep the user's cells |
| N6 | A row where every finder errored reads `no-verified-address` | New reason `finders-unavailable` when no finder gave an answer for the row (each errored, or was dropped for a bad key). Summary line with its own advice: re-run later, nothing was bought for those rows |
| NI-6 | Clay headers (`First Name`, `Company Domain`) refused with no mapping and no columns list | Headers match after normalizing (lowercase, runs of non-alphanumerics become `_`) against an alias list per field. The refusal lists the columns found and the names each needed column accepts. The email column written to is the mapped one |
| N7 | The MCP result omits dropped, halted, interrupted, suppression-off and stale-lock states | The MCP body carries `run` (capped, dropped, halted, interrupted, crashed, suppression), `warnings` (stale lock, unreadable cache lines, no ceiling) and `degraded`, a list that is empty only when the run had none of these states |
| N1 | Stale-lock race: two holders after a crash | Breaking a stale lock is serialized by a second `wx` file (`<lock>.break`). Inside it the lock is re-read and removed only if it is still the same stale holder. A break file left by a crash refuses with its path, never guesses |
| N2 | A throw after `acquireLock` outside execute's try leaks the lock in the MCP server | prepare releases its locks if anything after acquisition throws; execute releases in `finally`; the MCP call releases in `finally` |
| N3 | The out dir has no lock | Every run (dry or real) takes `<out>/.waterfall-out.lock`. A second run on the same `--out` refuses at start, naming the holder |

Minors m1 to m5: not present in the PR #1 review record (`gh pr view 1 --comments`, the reviews and
issue-comments APIs, the branch log). Not invented; listed as open questions in the PR.

## Design decisions

- The placeholder discriminator is the `@`, not a list of placeholder words. A list misses the next
  spelling; a cell without `@` cannot be an address. A cell with `@` that is malformed still counts
  as the user's (it is theirs to fix; `--refind` overrides).
- Header aliases (after normalization):
  - `first_name`: first_name, firstname, first, given_name
  - `last_name`: last_name, lastname, last, surname, family_name
  - `domain`: domain, company_domain, website, company_website, company_url, website_url
  - `email`: email, email_address, work_email, business_email
  Earlier aliases win when two columns match. `Email Opt Out` and similar do not match.
- More than one email column. An address in any column that holds addresses (the mapped one, or
  any other whose header contains `email` and has at least one cell with `@`, such as
  `Work Email` or `Contact Email`) counts as the person's existing address. The argument: the cost
  of the other choice is paying for a person the user already has an address for, silently, and
  that is the exact failure this tool exists to prevent; the cost of this choice is a skipped row
  the user can re-open with `--refind`, after a warning that names both columns. The summary and the
  dry run name the column read as email (`email column`), the found address is written into the
  mapped column, and a warning names every other column holding addresses. Two columns matching
  one input (`First Name` and `first_name`) produce a warning naming the one used (earlier alias,
  then leftmost) and the ones ignored. Over MCP these are `warnings` (so `complete` is false) and
  `columns: { email, alsoHoldingEmail }`.
- `finders-unavailable` is decided per row: no finder produced an answer (hit, miss, mismatch or
  malformed, live or cached). A verifier outage is out of scope here and still reads
  `no-verified-address`.
- Money rules unchanged: the ceiling, cache, suppression and ledger code paths are not altered
  beyond trimming the person and clearing a placeholder email.

## Divergences from the row as written

- The row says CommonJS; the repo is ES modules (`"type": "module"`). The repo's convention wins.
- N1 is fixed with a serializing break file plus a re-read, not a rename-aside: a rename-aside can
  move a live holder's fresh lock when three runs race, a break file cannot.

## Prior art (checked 2026-11-16)

main is 2 commits (`146119d`), no open PRs, one other branch. `src/` had no placeholder handling and
no `First Name` mapping. Baseline `npm test` = 138 pass, 0 fail, exit 0.

## Gates

- `npm test` (`node --test test/*.test.js`), exit 0.
- `npm run demo` and `npm run demo:dry` print exactly the README blocks (held by `test/demo.test.js`).
- A Clay-shaped synthetic fixture (`test/fixtures/clay-export.csv`) proves every row lands in the
  right state end to end with `--replay`.
