# verified-email-finder: own-key enrichment, verified, cached, suppressed, ledgered

Status: spec, written before any code (2026-10-05). The code is held to this file; when they
disagree, the code changes or this file changes in the same commit.

## 1. Who it is for, and the job

Practitioners and agencies who left (or are leaving) Clay after the July 2026 Actions pricing. Clay
bills a platform Action even when the enrichment runs on the user's own provider key. What those
users paid Clay for was the orchestration: a cheapest-first ladder across providers, a verification
gate, dedupe, and a view of what was spent. This tool is that orchestration, on the user's keys, on
the user's machine.

```
verified-email-finder enrich leads.csv --providers leadmagic,hunter,apollo \
  --verify millionverifier --crm hubspot --max-cost 20 [--dry-run]
```

Writes `enriched.csv`, `skipped-in-crm.csv`, `unresolved.csv`, `ledger.json`.

## 2. Scope

1. Cheapest-first finder ladder across adapters the user lists (`--providers`).
2. Verification gate: a finder's address is a claim. A row is written to `enriched.csv` only when the
   independent verifier (`--verify`) returns `valid` for that exact address.
3. Local cache: every paid answer (finder answer per person, verifier verdict per address) is stored
   on disk; a re-run or a duplicate row never pays twice for the same answer.
4. CRM suppression BEFORE spend: each row is checked against the CRM before any paid call. A row
   already in the CRM goes to `skipped-in-crm.csv` and costs nothing. A row whose CRM check failed
   is not enriched (no proof it is new means no spend).
5. Hard cost ceiling (`--max-cost`): a paid call is refused if `spent + that call's price` would
   exceed the ceiling. Refusal is a ledger line, and the run stops making paid calls.
6. Per-attempt ledger (`ledger.json`): every CRM check, finder call, verifier call, cache hit,
   refusal and outage is one line, with cost. Totals include **wasted** spend: money paid for
   answers the verifier rejected.
7. Dry run: no paid calls. Runs suppression and cache (both free) and projects best/worst spend for
   the remaining rows against the ceiling.
8. Refusals at start (exit 2, nothing spent): unknown adapter name, missing key for any listed
   adapter (all missing keys named at once), no `--verify`, no `--max-cost` on a real run (unless
   `--no-ceiling`), a price that is not a finite number >= 0, unreadable CSV, rows lacking the
   inputs, an unwritable `--out` or cache location, a foreign cache file, a cache or an `--out` in
   use by another run, and foreign output files in `--out` (unless `--overwrite`).
9. Replay mode (`--replay <dir>`): adapters talk to recorded synthetic responses instead of the
   network; no keys needed. This powers the tests and the keyless demo.
10. MCP server (`verified-email-finder-mcp`, stdio, JSON-RPC 2.0) exposing the same engine.
11. Adapters: finders `leadmagic`, `hunter`, `apollo`; verifier `millionverifier`; CRM
    `hubspot`. Adapter five (LinkedIn profile URL lookup) is specified in §10 and built only if the
    core lands with room.

## 3. Non-scope

- No hosting, accounts, telemetry or upload. Keys stay in the user's environment.
- No SMTP probing or pattern guessing (openenrich does this well; use it as a free rung upstream).
- No phone numbers, firmographics, or company enrichment.
- No writing to the CRM. Suppression is read-only.
- No post-spend CRM re-check by the found address (a person in the CRM under a different name is
  not caught). Named here so nobody assumes it.
- No retries on an outage: it is recorded and the ladder moves on. A speed limit is the one exception:
  the call was refused and not charged, so the run waits for the reset (up to about a minute, three
  times) and asks again.
- No concurrency. Rows run in order so the ceiling and the ledger are exact and reproducible.

## 4. Prior art, read 2026-10-05 via `gh`

| | openenrich/openenrich (7 stars) | masteranime/enrichment-kit (40) | shehraan/DeepTrace-CLI (0) | this |
|---|---|---|---|---|
| Install | `npx openenrich` (npm 404 on 2026-10-05) | `npx enrichment-kit` (npm 404) | pip from source | clone, `node`, zero deps |
| Own keys | yes, 2 paid adapters | yes, 5 (one is dead Proxycurl) | mock + Hunter | yes, 4 finders + verifier + CRM |
| Unverified answer written to output | yes, best unverified result returned with `verified=false` | yes, `emailVerified` is a provider flag | n/a | **never**; only an independent verifier's `valid` writes a row |
| Who verifies | the provider's own flag or local SMTP | the provider's own flag | n/a | a separate verifier adapter, every address |
| CRM suppression before spend | no ("CRM sync" not built) | no | no | **yes**, and a failed CRM check blocks spend |
| Cost ceiling | yes, skips a paid rung that would cross | no | no | yes, refuses and **stops paid calls**, refusal is a ledger line |
| Missing key | provider "skipped silently" | provider omitted | n/a | **refusal at start**, every missing var named |
| Outage | `if (!res) continue` (silent) | silent miss | logged to SQLite | ledger line with the error |
| Ledger | aggregate per source | per-row cost | per-attempt SQLite | per-attempt JSON incl. wasted spend |
| MCP | yes | no | no | yes |

Others: OpenProspector is a hosted web app; YALC wraps FullEnrich only; hubspot-dedupe-agent
dedupes inside the CRM (it does not stop spend on people already there).

What this does that none of them do together: verified-only writes against an independent
verifier, CRM suppression before spend, a ceiling that refuses before crossing and halts paid work,
missing-key refusal, outages as ledger lines, a per-attempt ledger with wasted spend, and MCP.
openenrich is the closest and the better tool for free local verification; the honest pairing is
openenrich's free rungs upstream, this tool for the paid ladder.

## 5. Adapter interface (capability over vendor)

The engine never names a provider. It sees adapters:

```js
{
  name: 'hunter',                 // the CLI name
  kind: 'finder' | 'verifier' | 'crm',
  envKey: 'HUNTER_API_KEY',        // required in live mode
  price: 0.0049,                   // USD per paid call, list-price estimate, overridable (--prices)
  billsOn: 'hit' | 'call',         // a miss costs 0 when billsOn === 'hit'
  // finder:   find(person, ctx)   -> { email } | { email: null }
  // verifier: verify(email, ctx)  -> { status: 'valid'|'invalid'|'catch-all'|'unknown'|'risky' }
  // crm:      lookup(person, ctx) -> { present: boolean, id? }
}
```

`ctx = { key, transport }`. `transport(request) -> { status, body }` is either the live
`fetch` wrapper or the replay reader. Adapters throw on transport error or non-2xx (except a
documented "not found" status); the engine turns the throw into an `error` ledger line.

Person input columns: `first_name`, `last_name`, `domain`, optional `email`. Headers match after
normalizing (lowercase; runs of anything not a letter or digit become one `_`) against an alias
list, earlier aliases winning (`src/columns.js`): `first_name` also accepts `First Name`,
`firstname`, `first`, `given_name`; `last_name` also `Last Name`, `lastname`, `last`, `surname`,
`family_name`; `domain` also `Company Domain`, `Website`, `Company Website`, `company_url`,
`website_url`; `email` also `Email Address`, `Work Email`, `Business Email`. A missing required
column refuses, listing the columns found and the names each missing column accepts.
When two columns match one input the earlier alias, then the leftmost, is used and a warning names
the one used and the ones ignored. A header naming somebody else (`Owner Email`, `Manager Email`, `SDR Email`) is never read as the lead's
address, and a warning says so. Any other column whose header contains `email` and that holds an
`@` in some cell (`Work Email` beside `Email`, `Contact Email`) is also read: an address in any of
them counts as existing (`already-has-email`, `--refind` overrides), a warning names them, and the
summary and dry run print `email column <used>; also holding addresses: <others>`. A row with no `first_name`+`last_name`+`domain` is unresolved with reason `missing-input`.
First and last name are trimmed once by the engine, so the finders, the CRM and the cache key all
see the same value (a padded cell cannot cache a miss that a clean row is then served); output files
keep the user's cells.

## 6. Verification rule

`valid` is the only accepting status. `catch-all`, `risky`, `unknown`, `invalid`, a verifier error,
and a verifier refused by the ceiling all keep the address out of `enriched.csv`. Only a verdict is a
rejection that counts as wasted; a verifier error leaves the row `verifier-unavailable`. A rejected address sends the row to
the next finder. The verifier's verdict is cached per address; a verifier `error` result (or any
unrecognised result) is an outage, thrown, and never cached.

Address rule: a finder answer must be exactly one syntactically valid address (one `@`, no
whitespace, comma, semicolon or brackets, a non-empty local part, valid domain labels and an
alphabetic TLD), else the finder line is `malformed-address`, wasted, and the next finder is tried.

Domain rule: before verification, the address's domain must equal the row's normalized company
domain or be a subdomain of it (`eu.acme.com` matches `acme.com`; `acme.com.evil.example`,
`notacme.com` and a parent domain do not). Otherwise the finder line is `domain-mismatch`, its cost
is wasted, the verifier is not called, and the next finder is tried. Domains are normalized
(lowercase; scheme, `www.`, port, path and trailing dot stripped) for adapters, suppression, the
cache key and this check; output files keep the user's value.

Auth rule: three consecutive 401/403 failures from one adapter drop a finder for the rest of the run
(`dropped` line, `run.dropped`, summary `DROPPED`), or halt the run if it is the verifier or the CRM
(`halted` line, `run.halted`, summary `HALTED`, later rows reason `halted`). MillionVerifier reports a wrong key as
HTTP 200 with an error field, and its adapter raises it as a 401. A provider that is out of credits is
raised as a 402, and the advice is to add credits.

Outage rule: a verifier error ends the row's ladder (no further finder is bought for it), and three
consecutive verifier errors of any kind halt the run.

## 7. Cache and suppression

Cache file: `--cache <path>` (default `.verified-email-finder/cache.json`), an append-only journal. Line 1 is the
format marker `{"verified-email-finder":"cache","version":1}`; every later line is `{"k": key, "v": answer}`,
appended synchronously the moment an answer is bought (later lines win; a torn last line from a
crash is ignored). It is never rewritten from memory (another process may have appended answers
this one never saw); a dry run never touches it.
`--fresh` ignores what is cached for reads; it never truncates the journal (a paid answer is never
thrown away). A file
without the marker (unrelated JSON, `null`, `[]`, empty) is a start refusal and is never read or
overwritten. Keys: `finder:<adapter>:<first>|<last>|<domain>` (lowercased, trimmed) and
`verify:<adapter>:<email>`. Values are the adapter's answer (including a miss). A cache hit is a
ledger line with `cached: true, cost: 0`. Two identical rows in one file pay once.

Lock: a real run takes an exclusive lockfile `<cache>.lock` (created with `wx`; pid, start time,
host) at the end of prepare and removes it when the run ends or the process exits, and on any
throw after it is taken (prepare releases on its own errors, execute and the MCP call release in
`finally`), so a long-lived MCP server is never locked out of a cache by a failed call. A second
process on the same cache refuses at start, nothing spent. A lock on this host whose pid is gone is
removed with a warning; a lock from another host, or an unreadable one, refuses with its path.
Removing a stale lock is serialized by a second exclusive file, `<cache>.lock.break`: inside it the
lock is re-read and removed only if it is still the same stale holder, so runs that start together
after a crash end with exactly one holder. A break file left by a run that crashed mid-break (a
dead pid, or an empty file still there after a second) refuses with its path (`if no verified-email-finder
run is active, delete it`).

An in-use refusal (either lock) names the lock file and says it may be deleted if no verified-email-finder run
is active, because after a reboot the recorded pid can belong to an unrelated live process.

A lock file read between its creation and its write (another run is taking it) is re-read for up
to 200 ms before it is called unreadable, so a racing run is told "in use", never to delete it.

Out-dir lock: every run, a dry run included, takes `<out>/.verified-email-finder-out.lock` the same way, before
the cache lock and before the out dir's contents are inspected (so a racing run is told "in use",
never that a live run's half-written journal is a foreign file to overwrite). A second run on the same `--out` (a dry run, or a run on another cache) refuses at
start naming the holder, so it can never rotate a live run's attempts journal or overwrite its
`enriched.csv`. Runs one after another on one `--out` are unchanged.

Rows whose `email` cell holds an address (contains `@`) are skipped (ledger reason `already-has-email`,
no CRM call, no spend) and written unchanged to `already-had-email.csv`, unless `--refind` (MCP `refind: true`). A cell without `@` (`N/A`, `-`, `null`,
`TBD`, blank) is a placeholder: the row is enriched, and the CRM is not asked about the placeholder.

Suppression: before any finder runs for a row, `crm.lookup(person)` (first+last+email-domain, ORed
with the email when present). `present` -> `skipped-in-crm.csv` with `crm_id`. `error` -> unresolved,
reason `crm-unavailable`. `--crm` is optional; without it the ledger records `suppression: off`.

## 8. Cost-ceiling semantics

- `spent` = sum of actual charges so far (a `billsOn: 'hit'` miss charges 0; an error charges 0).
- Before each paid call: if `spent + adapter.price > maxCost` the call is refused: ledger line
  `outcome: 'refused-ceiling'`, run flag `capped: true`, and **no further paid calls** in the run.
  Free work (cache, CRM) continues; later rows needing paid calls are unresolved with reason
  `ceiling`.
- `spent + price === maxCost` is allowed.
- The ceiling is per run. `totals.spentAllRuns` / `totals.runsInOutDir` sum every kept attempts
  journal of ours in `--out`, so cumulative spend on one list is recorded; the ceiling ignores it.
- Fail closed: a price or running total that is not a finite number >= 0 refuses the call (and caps
  the run). `--prices` values are validated at start: finite numbers >= 0, known adapter names, a
  plain object.
- A real run requires `--max-cost` or an explicit `--no-ceiling` (MCP: `maxCost` or
  `noCeiling: true`); a dry run requires neither.
- Dry run: best case per row = cheapest finder + verifier; worst = every finder + a verifier call
  per finder. The projection says whether the ceiling would bind.

## 9. Ledger schema (`ledger.json`, version 1)

```json
{
  "verified-email-finder": "ledger",
  "version": 1,
  "run": { "mode": "live|replay", "dryRun": false, "maxCost": 20, "finders": ["..."],
           "verifier": "...", "crm": "...|null", "suppression": "on|off", "capped": false,
           "dropped": [{ "adapter": "...", "reason": "..." }], "halted": null,
           "interrupted": true, "crashed": "message", "startedAt": "ISO-8601" },
  "totals": { "rows": 0, "suppressed": 0, "enriched": 0, "unresolved": 0,
              "spent": 0, "wasted": 0, "cacheHits": 0, "errors": 0 },
  "byAdapter": { "<name>": { "calls": 0, "spent": 0, "hits": 0, "wasted": 0, "errors": 0 } },
  "attempts": [ { "row": 1, "adapter": "hunter", "kind": "finder", "outcome": "hit",
                  "email": "a@b.example", "cost": 0.0049, "cached": false, "error": null } ],
  "projection": null
}
```

Outcomes: crm `present|absent|error|halted`; finder
`hit|miss|malformed-address|domain-mismatch|error|refused-ceiling|dropped`; verifier
`valid|invalid|catch-all|risky|unknown|error|refused-ceiling|halted`; row-level `not-attempted`
(adapter `-`, kind `row`, with `reason`). Money is rounded to 6 decimals. `run.finders` is the
ladder in the order it ran (sorted by price).

`unresolved.csv` reasons: `missing-input`, `crm-unavailable`, `no-verified-address`,
`finders-unavailable` (no finder gave an answer for the row: each errored or was dropped; nothing was
bought; the summary prints `finders unavailable N` with the advice to re-run later),
`verifier-unavailable` (the verifier errored on an address, so it was never judged; the finder
answer is cached and is not counted as wasted; the summary prints `verifier unavailable N` with the
advice to re-run later), `ceiling`,
`halted`, `interrupted`, `dry-run`, `dry-run-duplicate` (a duplicate person in a dry run, free in the
real run).

Durability: each attempt is appended to `ledger.attempts.jsonl` (marker line
`{"verified-email-finder":"attempts","version":1,"startedAt":...}`) as it is recorded. An existing journal is
never truncated: it is renamed to `ledger.attempts.<startedAt>.jsonl` before the new run starts, and
an out dir holding our journal (even without `ledger.json`, after a kill) counts as ours. `ledger.json` and the CSVs are written
atomically (temp file, then rename) at the end; on a crash `ledger.json` is still written with
`run.crashed`. On the first SIGINT the in-flight call finishes, the run stops, everything is saved,
and the CLI exits 130 with a line saying what was saved.

Output files: the user's header and cells pass through verbatim. Only the tool's columns are
written: `email`, `email_source`, `email_verifier`, `email_status` in `enriched.csv` (the mapped email
column, such as `Email` or `Work Email`, is replaced in place), `crm_id` and `reason` in the
side files. A user column with one of our names that holds anything is kept, and ours is written as
`new_<name>` with a warning. Before the first paid call `--out` and the cache location must be writable, and
`--out` may hold the output file names only if its `ledger.json` carries the `verified-email-finder: "ledger"`
marker, else `--overwrite` is required.

`wasted` = cost of finder answers that were rejected + cost of the verifier calls that rejected them.
A verifier error is not a rejection: the answer it failed to judge is not wasted.

## 10. Adapter five, specified: LinkedIn profile URL lookup

Input: first, last, company (or domain). Output column `linkedin_url`. Kind `profile`. The same
verification rule applies: a URL from a search provider is a claim; it is accepted only when a
second read of the profile (a different adapter or call) returns a name and current company that
match the input after normalization. Ledger, cache, ceiling and suppression apply unchanged. Not
built in v1 unless the core lands with room; when built it adds `--profiles <adapter>`.

## 11. MCP surface

`verified-email-finder-mcp` (stdio, newline-delimited JSON-RPC 2.0, protocol `2024-11-05`):
- `enrich_csv { path, providers[], verify, crm?, maxCost?, noCeiling?, prices?, fresh?, overwrite?, outDir?, cache?, replay? }` ->
  `{ complete, degraded[], warnings[], run: { capped, suppression, dropped, halted, interrupted }, columns, totals, capped, projection, byAdapter, files }`.
  `degraded` holds one line per state the CLI reports (outages with the count per adapter, capped,
  DROPPED, HALTED, interrupted, suppression off, `finders-unavailable`, `verifier-unavailable` and
  `crm-unavailable` rows, every warning); `complete` is true only when it is empty. A parity test
  runs one scenario per CLI state and fails if the summary prints a state with no MCP line. A crash
  is a JSON-RPC error (`ledger.json` still records `run.crashed`), never a result body. Both tool
  descriptions name `complete`, `degraded` and `warnings` and say not to report done when
  `complete` is false.
- `plan_enrichment { ...same }` -> dry-run projection

The same start refusals apply and return `isError: true` with the reason. Writes are confined to a
root (`--root`, else `VERIFIED_EMAIL_FINDER_ROOT`, else the server's cwd): `outDir` and `cache` resolve inside
it, and anything outside (via `..`, an absolute path, or a symlink, resolved through the deepest
existing ancestor) is refused before any file is created. Tool calls are serialized, so runs that
share a cache never buy the same answer twice.

## 12. Gates

- `npm test` (`node --test`), zero runtime dependencies, zero dev dependencies.
- `npm run demo` runs the keyless replay demo; a test checks the README's demo block against it.
- Exit codes: 0 done, 2 refused at start, 1 unexpected crash.
