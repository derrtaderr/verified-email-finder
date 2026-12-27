---
name: verified-email-finder user flow
read_by: the pre-ship check, which walks the build against this file before the repo goes public
status: current
---
# Flow: verified-email-finder

## Entry points

1. **Clean clone, no keys.** `git clone`, `npm test`, `npm run demo`, `npm run demo:dry`. Needs Node 20+ only.
2. **CLI on a real list.** `node bin/verified-email-finder.js enrich leads.csv --providers ... --verify ... [--crm ...] --max-cost N`, keys in the environment.
3. **Agent over MCP.** `bin/verified-email-finder-mcp.js` in an MCP client config; tools `enrich_csv` and `plan_enrichment`.

## Happy path (real list)

1. User exports a CSV with first name, last name and company domain columns (plus any other columns). A Clay export's own headers (`First Name`, `Last Name`, `Company Domain`, `Work Email`) are accepted as they are.
2. Runs with `--dry-run`. Sees rows skipped in the CRM, rows that would need spend, the projected best and worst spend, and whether the ceiling binds. Nothing bought, cache untouched.
3. Runs the same command without `--dry-run` and with `--max-cost`.
4. Opens `enriched.csv` (only verifier-valid addresses, original columns kept): the address in the mapped email column (`email`, or a Clay `Email` / `Work Email`; `email` is added if there is none), plus `email_source, email_verifier, email_status`.
5. Reads `skipped-in-crm.csv` (with `crm_id`), `already-had-email.csv` (unchanged rows, when there are any) and `unresolved.csv` (with `reason`).
6. Reads `ledger.json` (each call as it happened is in `ledger.attempts.jsonl`) `totals.wasted` and `byAdapter` to see which provider's answers were thrown away.
7. Re-runs later on an overlapping list. Cached people cost $0 (cache hits counted in the summary).

## Every refusal state (exit 2, nothing spent, message on stderr starting `refused:`)

| Trigger | Message contains |
|---|---|
| No arguments | usage text (exit 2) |
| Unknown command | `unknown command` |
| Unknown flag | `unknown flag` |
| CSV path missing, unreadable, or a directory | `cannot read` |
| No `--providers` | `--providers is required` |
| No `--verify` | `--verify is required` |
| Unknown adapter name | `unknown adapter "x" (known: ...)` |
| Adapter in the wrong slot | `"hubspot" is a crm, not a finder` |
| Missing key(s), live mode | `missing key(s), nothing was spent:` and every variable |
| Bad `--max-cost` | `--max-cost must be a number` |
| Real run without `--max-cost` or `--no-ceiling` | `--max-cost is required for a real run (or pass --no-ceiling)` |
| Both `--max-cost` and `--no-ceiling` | `--no-ceiling and --max-cost contradict` |
| Bad `--prices` file | `is not a readable JSON file` |
| `--prices` not an object | `--prices must be a JSON object of adapter name to dollars` |
| A price that is a string, negative, NaN or infinite | `price for "x" must be a finite number >= 0` |
| `--prices` names an unknown adapter | `--prices names unknown adapter` |
| `--out` is an existing file | `is a file, not a directory` |
| `--out` or `--cache` location not writable | `is not writable` |
| `--out` holds output files verified-email-finder did not write | `not written by verified-email-finder; pass --overwrite to replace` |
| `--replay` dir missing | `does not exist` |
| CSV lacks required columns (no accepted header variant either) | `missing column(s): first_name, last_name, domain`, then `columns found: ...` and `<column> accepts: ...` for each |
| A row has filled cells past the last column | `line N has X cells but the header has Y` |
| A quoted cell never closes | `the quote opened on line N is never closed` |
| A stray quote swallows rows until a later quote | `the quote opened on line N runs into line M` |
| An option with no value (`--crm ""`) | `--crm needs a value` |
| A key with a space or line break | `<KEY> holds a space or a line break; paste it again` |
| CSV has a header only | `has no data rows` |
| Cache file that is not a verified-email-finder cache (unrelated JSON, `null`, `[]`, empty) | `is not a verified-email-finder cache` |
| Cache in use by another run (live lock) | `is in use by another verified-email-finder run (pid N, started ...); wait for it, or use a different --cache; if no verified-email-finder run is active (a pid can be reused after a reboot), delete <cache>.lock` |
| `--out` in use by another run, a dry run included (live lock) | `--out <dir> is in use by another verified-email-finder run (pid N, started ...); wait for it, or use a different --out; if no verified-email-finder run is active (a pid can be reused after a reboot), delete <out>/.verified-email-finder-out.lock` |
| Unreadable cache lock file | `cache lock ... is unreadable; if no run is active, delete it` |
| A `.lock.break` file left by a run that crashed while removing a stale lock | `cache lock ....lock.break was left by a crashed run (pid N); if no verified-email-finder run is active, delete it`, or for an empty one `... has been held for over a second (left by a killed run, or unreadable); if no verified-email-finder run is active, delete it` |
| MCP `outDir` / `cache` outside the server root (`..`, absolute, symlink) | `is outside the server root` |

Over MCP each refusal returns `isError: true` with the same text (flags named as MCP fields:
`maxCost`/`noCeiling`, `outDir`, `overwrite: true`). Every non-refusal degraded state below that
the CLI prints also appears in the MCP result's `degraded` list (and warnings in `warnings`), with
`complete: false`, so an agent cannot report a partial run as done.

## Non-refusal degraded states (run continues, recorded)

| State | Where it shows |
|---|---|
| `--no-ceiling` given | stderr `warning: --no-ceiling: nothing caps spend on this run` |
| No `--crm` | summary `(suppression off)`, ledger `run.suppression: "off"` |
| Provider outage / HTTP error | ledger line `outcome: "error"` with the message; summary `outages N`; ladder moves on |
| Verifier outage | ledger line `error`; address kept out, not counted as wasted; row unresolved, reason `verifier-unavailable`, summary `verifier unavailable N (... re-run later to verify them from the cache)` if nothing else verifies |
| CRM check fails for a row | ledger `crm` line `error`; row unresolved, reason `crm-unavailable`, no spend on it |
| Ceiling reached | ledger `refused-ceiling` line; `run.capped: true`; later rows `not-attempted` / reason `ceiling` |
| Nothing verifies | row unresolved, reason `no-verified-address` |
| Every finder errored (or was dropped) on a row | row unresolved, reason `finders-unavailable`; summary `finders unavailable N (every finder errored; ... re-run later to retry them)` |
| Address off the company domain | finder line `domain-mismatch`, counted wasted, next provider tried |
| 3 consecutive 401/403 from a finder | ledger `dropped` line, `run.dropped`, summary `DROPPED <name> ...; check <KEY>` |
| 3 refusals in a row because the account has no credits | as for a wrong key, with `out of credits; add credits to your <name> account` |
| A provider's speed limit | stderr `waiting Ns for the <host> speed limit`; the run continues |
| A provider's answer has an unknown shape | ledger line `error`, `unexpected answer`; never cached, never read as "not found" |
| The run stops early and `--out` holds an earlier `enriched.csv` | the earlier file is kept as `enriched.<time>.csv`; the summary names it |
| 3 consecutive errors of any kind from the verifier | ledger `halted` line, `run.halted`, summary `HALTED ...; re-run later`; later rows reason `halted` |
| A column naming somebody else holds addresses (`Owner Email`) | stderr `warning: not reading Owner Email as the lead's email`; the lead is looked up |
| A filled column of the user's shares a name with ours (`Reason`) | stderr `warning: your Reason column is kept; ours is written as new_reason` |
| 3 consecutive 401/403 from the verifier or CRM | ledger `halted` line, `run.halted`, summary `HALTED ...`; later rows reason `halted` |
| Ctrl-C | in-flight call finishes; outputs and `ledger.json` written with `run.interrupted`; stderr `interrupted: saved N attempts ($X spent) ...`; exit 130; later rows reason `interrupted` |
| Crash mid-run | `ledger.json` written with `run.crashed`; cache and `ledger.attempts.jsonl` hold every paid attempt; the locks are released; exit 1 (over MCP the next call on that cache runs) |
| Dry run | summary `note: a dry run does not test finder or verifier keys` |
| Stale lock from a killed run | stderr `warning: removed a stale cache lock left by pid N` (cache) or `warning: removed a stale out dir lock left by pid N` (`--out`); run continues |
| More than one column holds email addresses | stderr `warning: more than one column holds email addresses: using X, also reading Y ...`; summary `email column X; also holding addresses: Y`; an address in any of them counts as existing |
| Two columns match one input (`First Name` and `first_name`) | stderr `warning: first_name matches more than one column: using "..." (column N); ignoring ...` |
| CSV has an email column | summary (and dry run) `email column <name>` |
| Unreadable cache lines | stderr `warning: cache ... had N unreadable line(s); skipped them`; run continues |
| Row already has an email (the cell contains `@`) | ledger `skipped` line, reason `already-has-email`; the row goes to `already-had-email.csv`; summary `already had an email N`; `--refind` overrides |
| Email cell holds a placeholder (`N/A`, `-`, `null`, no `@`) | treated as blank; the row is enriched |
| Finder answer not one valid address | finder line `malformed-address`, counted wasted, next provider tried |
| More than one run kept in `--out` | summary `spent across N runs in this out dir $X; the ceiling is per run` |
| Row lacks inputs | row unresolved, reason `missing-input` |

## Recovery

- Refusal: fix what the message names, re-run. Nothing was spent.
- Outages, including `finders-unavailable` and `verifier-unavailable` rows: re-run the same command. Outages were never cached, cached answers are free, so only the failed calls are retried.
- Capped: raise `--max-cost` and re-run. Everything already bought comes from the cache at $0.
- `crm-unavailable`: re-run once the CRM is reachable.
- Adapter drift (provider changed its API): shows as outage lines with the HTTP status; set that provider aside in `--providers` and open an issue.
- Foreign cache file: move it aside or pass `--cache <new path>`.
- Interrupted, crashed or killed: re-run the same command (no `--overwrite` needed); every paid answer comes from the cache at $0, and the earlier attempts journal is kept beside the new one.
- Cache in use: wait for the other run, or pass a different `--cache`. If no verified-email-finder run is active (after a reboot a pid can belong to another program), delete the `<cache>.lock` the message names.
- `--out` in use: wait for the other run, or pass a different `--out`. If no verified-email-finder run is active, delete the `<out>/.verified-email-finder-out.lock` the message names.
- DROPPED / HALTED: fix the named key, re-run.
- Foreign files in `--out`: choose another `--out` or pass `--overwrite`.
