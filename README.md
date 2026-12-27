# verified-email-finder

You have a list of people and no emails. Run this on it and you get a verified email for each person
it can find, using your own accounts with the email providers.

It asks the cheapest provider first and moves to the next only when it has to. A separate verifier
checks every address, and only the ones it calls valid are written. People already in your HubSpot
are skipped before you pay for them, and the run stops at the spending limit you set.

It has no dependencies, needs Node 20 or newer, and runs on your machine with your keys. Nothing is
hosted and nothing phones home.

```
verified-email-finder enrich leads.csv --providers leadmagic,hunter,apollo \
  --verify millionverifier --crm hubspot --max-cost 20
```

| File | Who is in it |
|---|---|
| `enriched.csv` | People with a newly found, verified email |
| `already-had-email.csv` | People who came in with an email, unchanged (written when there are any) |
| `skipped-in-crm.csv` | People already in your CRM |
| `unresolved.csv` | Everyone else, with the reason |
| `ledger.json`, `ledger.attempts.jsonl` | Every call and what it cost, including money spent on answers that were thrown away |

Every column of your CSV passes through unchanged. The tool writes only
your email column (`email`, or the export's `Email`, `Work Email` and the like; `email` is added if
there is none), `email_source`, `email_verifier` and `email_status` (and `crm_id`, `reason` in the
side files). If you already have a filled column with one of those names, yours is kept and ours is
written as `new_email_status`, `new_reason` and so on.

## Who this is for, and who it is not for

If you run enrichment for clients, or more than roughly 500 to 800 rows a month, and you are tired
of paying a platform per action to call providers on keys you already pay for, this is for you.

**Below about 500 rows a month a usage SaaS is cheaper than your time.** Provider minimums and the
setup hour cost more than the markup you would save. Use the SaaS, and come back when the bill hurts.

## Try it in one minute, no keys

```
git clone https://github.com/derrtaderr/verified-email-finder && cd verified-email-finder
npm test
npm run demo       # the whole run, on recorded answers
npm run demo:dry   # the same list as a dry run
```

The demo replays recorded responses for ten synthetic people (every domain is under the reserved
`.example` TLD, so every person in it is made up). It shows every behaviour at once. One person is already
in the CRM and costs nothing. One provider guesses an address the verifier calls catch-all, so it
is thrown away and the next provider is tried. One provider is down and the outage is a ledger
line. A duplicate row is served from the cache. A run of misses ends in an address the verifier
calls invalid. Then the ceiling refuses the next paid call and the run stops spending, while free
work (CRM suppression) carries on.

<!-- demo:start -->
```text
verified-email-finder replay: 10 rows, ceiling $0.1100 per run
  ladder          leadmagic > apollo > hunter, verified by millionverifier
  enriched        5  -> out/demo/enriched.csv
  skipped in CRM  2  -> out/demo/skipped-in-crm.csv
  unresolved      3  -> out/demo/unresolved.csv
  spent $0.1048, wasted $0.0416 on answers the verifier rejected
  cache hits 2, outages 1, capped yes
    hubspot          10 calls  $0.0000 spent  $0.0000 wasted  0 outages
    leadmagic         5 calls  $0.0300 spent  $0.0100 wasted  1 outages
    millionverifier   6 calls  $0.0048 spent  $0.0016 wasted  0 outages
    apollo            3 calls  $0.0400 spent  $0.0000 wasted  0 outages
    hunter            1 calls  $0.0300 spent  $0.0300 wasted  0 outages
  ledger -> out/demo/ledger.json
```
<!-- demo:end -->

The same list as a dry run. Nothing is bought, CRM suppression and the cache still run because
they are free, and the spend is projected against the ceiling.

<!-- demo-dry:start -->
```text
verified-email-finder replay (dry run, nothing bought): 10 rows, ceiling $0.1100 per run
  ladder          leadmagic > apollo > hunter, verified by millionverifier
  enriched        0
  skipped in CRM  2
  would need spend 7 (+1 duplicate, free from cache)
  spent $0.0000, wasted $0.0000 on answers the verifier rejected
  cache hits 0, outages 0, capped no
    hubspot          10 calls  $0.0000 spent  $0.0000 wasted  0 outages
  note: a dry run does not test finder or verifier keys
  projected spend $0.0756 to $0.4368 for 7 rows; ceiling binds: maybe
  ledger -> out/demo-dry/ledger.json
```
<!-- demo-dry:end -->

A test checks that both blocks above are exactly what the commands print, so they cannot go stale.

## The rules

1. **Every address is checked before it is written.** Every address goes to the verifier you name
   with `--verify`. Only `valid` is written to `enriched.csv`. Catch-all, risky, unknown, invalid
   and a verifier outage all keep it out, and the next provider is tried. An outage is not a
   verdict: if the verifier errored, the row reads `verifier-unavailable` (re-run later; the
   provider's answer is cached), the answer is not counted as wasted, and no other provider is
   bought for that row, because its answer could not be verified either. `--verify` is required.
2. **The address must be one valid address on the company's domain.** An answer that is not exactly
   one syntactically valid address (`a@x.com, b@acme.com`, `x@evil.com@acme.com`) is rejected as
   `malformed-address`. An address whose domain is not the row's
   `domain` (or a subdomain of it, so `eu.acme.com` counts for `acme.com`) is rejected as
   `domain-mismatch` before it is verified, counted as wasted, and the next provider is tried.
   Domains are compared normalized, so `https://www.Acme.com/` and `acme.com` are the same company.
3. **Suppression before spend.** With `--crm`, every row that needs an email is checked against the CRM before any paid
   call, by name and company domain, and also by email when the row has one. A person who is already there goes to `skipped-in-crm.csv` and costs nothing. If the CRM
   check itself fails, the row is not enriched, because there is no proof the person is new.
4. **Never buy the same answer twice.** Every paid answer (a provider's answer for a person, the
   verifier's verdict for an address) is appended to `.verified-email-finder/cache.json` the moment it is
   bought, and the file is never rewritten or truncated. Re-runs with the same providers and duplicate rows are free. Outages
   are never cached, so the next run retries them. A row on which every provider errored reads
   `finders-unavailable` in `unresolved.csv` (the summary counts them), so you re-run it later
   rather than give up on the person. One run writes a cache at a time: a second run on
   the same cache refuses at start, naming the pid that holds it (a lock left by a killed run is
   detected and removed). A row whose email cell already holds an address (anything with an `@`)
   is not bought again and goes to `already-had-email.csv` unless you pass `--refind`. Placeholders such as `N/A`, `-` or
   `null` are not addresses, so those rows are enriched like blank ones.
5. **The ceiling refuses before it is crossed.** `--max-cost 20` means a call is refused if what has
   been spent plus that call's price would pass $20. The refusal is a ledger line, and the run makes
   no further paid calls. A real run needs `--max-cost`, or an explicit `--no-ceiling`. **The ceiling
   is per run**: a re-run gets a fresh budget. `ledger.json` records `totals.spentAllRuns`, the spend
   summed across every run kept in that `--out` directory, and the summary prints it.
6. **Nothing paid for is lost.** Each attempt is appended to `ledger.attempts.jsonl` as it happens.
   Ctrl-C finishes the call in flight, buys nothing after it, writes `ledger.json` and the CSVs, and exits 130 saying what
   was saved; a second Ctrl-C leaves at once. A crash still writes `ledger.json` with `run.crashed`.
   Re-running the same command continues from the cache, and a previous run's
   `ledger.attempts.jsonl` is kept as `ledger.attempts.<started>.jsonl`, never truncated.
7. **A bad key or an empty account stops itself.** Three refusals in a row (a wrong key, or no credits
   left) from a provider drop it for the rest
   of the run (`DROPPED` in the summary). From the verifier or the CRM they halt the run (`HALTED`),
   because nothing can be accepted or suppressed without them. Three verifier errors in a row of any
   kind halt it too, so an outage never leaves you with a list of paid, unchecked addresses. A dry run does not test keys.

Refusals at start (exit code 2, nothing spent): a list that cannot be read safely (a quote that never
closes, or a row with more filled cells than the header), a key with a space in it, an option with no
value, a missing key for any adapter you listed (every
missing variable named at once), an unknown adapter, a price that is not a number, no `--verify`,
no `--max-cost` on a real run, an `--out` or `--cache` location that is not writable, a cache file
that is not a verified-email-finder cache, a cache already in use by another run, an `--out` directory another
run (a dry run included) is writing, and output files in `--out` that verified-email-finder did not write (pass
`--overwrite` to replace them).

## Real runs

There is nothing to install beyond Node. Run `node bin/verified-email-finder.js enrich ...` from the clone, or
run `npm link` once in the clone to get a `verified-email-finder` command on your PATH (the examples use it).

Set the keys for the adapters you list.

| Adapter | Kind | Environment variable | Default price per paid call |
|---|---|---|---|
| leadmagic | finder | `LEADMAGIC_API_KEY` | $0.01, on a hit |
| apollo | finder | `APOLLO_API_KEY` | $0.02, on a hit |
| hunter | finder | `HUNTER_API_KEY` | $0.03, on a hit |
| millionverifier | verifier | `MILLIONVERIFIER_API_KEY` | $0.0008, per call |
| hubspot | crm | `HUBSPOT_ACCESS_TOKEN` (private app, `crm.objects.contacts.read`) | free |

The prices are list-price estimates. Your plan's price is what matters, so put it in a file and
pass `--prices prices.json`, for example `{"hunter": 0.024, "apollo": 0.015}`. The ladder sorts
on these prices, and the ceiling and the ledger use them. Prices must be plain numbers of dollars
(a string such as `"0.05"`, a negative or an unknown adapter name refuses at start).

Your CSV needs a first name, a last name and a company domain column. A Clay export works as it is:
headers match in any case or spacing, and the common export names are accepted (`First Name`,
`Last Name`, `Company Domain`, `Website`, `Company Website`, `Work Email`, `Email Address`). A full
website URL in the domain column is fine. If none matches, the refusal lists the columns it found
and every name it accepts. Other columns pass through. If a row has an email column, the CRM check
uses it, and the found address is written into that same column. The summary names the column it
read as email. If another column also holds addresses (a filled `Work Email` beside a blank
`Email`, or a `Contact Email`), an address in any of them counts as existing, so that person is not
bought again, and a warning names the columns (`--refind` looks again). A column that names somebody
else or a shared inbox (`Owner Email`, `SDR Email`, `Company Email`) is never read as the lead's address, and a warning
says so. Two columns for one input,
such as `First Name` and `first_name`, get a warning naming the one used.

Start every real list with `--dry-run`, read the projection, then run it with a ceiling.

**Checked on real accounts (2026-12-26).** Every provider in the table has been run live,
including how it answers a wrong key. Start your first list small (`--max-cost 1`) and read
`ledger.json`. Free accounts are slow, because their speed limits are low (LeadMagic's trial
allows two lookups a minute). The run waits and says so (over MCP, in `waits`). An adapter whose
provider changed its API shows up as outage lines with the HTTP status, never as silent misses. A
call that times out is recorded as $0, though the provider may have charged for it. If you are
willing, file a [ledger report](.github/ISSUE_TEMPLATE/ledger-report.md) issue with your run
totals (never rows or addresses), which is how the adapters and default prices get corrected.

## Reading the ledger

`ledger.json` has one line per attempt (and `ledger.attempts.jsonl` gets each line as it happens):
the CRM check, each provider call, each verifier call, each cache hit, each refusal, each outage,
each `domain-mismatch` and each dropped provider, with its cost. `totals.wasted` is the money paid
for provider answers that were rejected (by the verifier or for being off the company domain), plus
the verifier calls that rejected them. `byAdapter` splits spend, hits, waste and outages by adapter,
which is how you find the provider whose cheap answers are costing you the most. The full schema is
in [SPEC.md](SPEC.md) section 9.

## Use it from an agent (MCP)

The server is `bin/verified-email-finder-mcp.js` in your clone. Add it to your MCP client's config with
absolute paths (for Claude Code, a `.mcp.json` in your project or `claude mcp add`; for Claude
Desktop, `claude_desktop_config.json`). Only set the keys for adapters you use.

```json
{
  "mcpServers": {
    "verified-email-finder": {
      "command": "node",
      "args": ["/absolute/path/to/verified-email-finder/bin/verified-email-finder-mcp.js", "--root", "/absolute/path/to/your/lists", "--max-cost", "5"],
      "env": {
        "LEADMAGIC_API_KEY": "...", "HUNTER_API_KEY": "...", "APOLLO_API_KEY": "...",
        "MILLIONVERIFIER_API_KEY": "...", "HUBSPOT_ACCESS_TOKEN": "..."
      }
    }
  }
}
```

Two tools. `enrich_csv` runs the verified-email-finder, and `plan_enrichment` is the dry run. Both take
`path`, `providers`, `verify`, and optionally `crm`, `maxCost`, `noCeiling`, `prices` (an object
such as `{"hunter": 0.024}`), `fresh`, `refind`, `overwrite`, `outDir` and `replay`. The same rules
and refusals apply: `enrich_csv` without `maxCost` refuses.

You set what the agent may spend when you start the server. `--max-cost 5` is the most it can spend
across all its calls until the server restarts. Without it, the agent picks the ceiling of each run.
`--prices prices.json` sets your own prices, and the agent can raise a price but never lower one.
`noCeiling: true` is refused unless you start the server with `--allow-no-ceiling`.
`--cache /absolute/path/answers.json` moves the saved answers. The agent cannot, because a saved answer counts as verified.
For the same reason, do not use a folder somebody sent you as the root until you have deleted any
`.verified-email-finder` folder in it.

The result carries everything the CLI would have printed as a warning or a degraded state, so an
agent cannot report a partial run as done. `complete` is false whenever `degraded` is not empty.
`degraded` has one line each for adapter outages, capped, a dropped provider, a halt, an interrupt,
suppression off, `finders-unavailable`, `verifier-unavailable` and `crm-unavailable` rows, and every
warning. `warnings` holds notices such as a removed stale lock, unreadable cache lines, no ceiling, a
second column holding addresses, or two columns for one input. `run` has `mode` (`live` or `replay`), `capped`, `suppression`,
`dropped`, `halted` and `interrupted`; `columns` names the email column read and any other holding
addresses; `totals`, `byAdapter`, `projection` and `files` follow. A crash is a JSON-RPC error, not
a result (`ledger.json` still records `run.crashed`). The tool descriptions tell the agent all of
this.

The server only reads and writes inside its root: `--root`, else `VERIFIED_EMAIL_FINDER_ROOT`, else the directory it was
started in. Relative paths resolve inside the root, and a `path`, `replay` or
`outDir` outside it (via `..`, an absolute path or a symlink) is refused. `path` must be a `.csv` file. `outDir` defaults to the
root and the cache to `.verified-email-finder/cache.json` under it. Tool calls run one at a time, so two runs
sharing a cache never buy the same answer twice.

Enriching ten thousand rows burns no model tokens, because the verified-email-finder is a plain
program and makes no model calls.

## How this compares

Read on 2026-10-05. [openenrich](https://github.com/openenrich/openenrich) is the closest and the
better tool for free local verification (SMTP, patterns, catch-all detection). It has a
`--max-cost` that skips a paid rung which would cross the cap, and a dry run. It returns the best
unverified answer when nothing verifies, skips a provider silently when its key is missing, has no
CRM suppression, and keeps an aggregate ledger.
[enrichment-kit](https://github.com/masteranime/enrichment-kit) has more providers and a cache, but
trusts each provider's own "verified" flag and has no cost ceiling or CRM suppression.
[DeepTrace](https://github.com/shehraan/DeepTrace-CLI) explains every attempt, on mock providers.

What this does that none of them do together is write only addresses an independent verifier
called valid, suppress against the CRM before spending, refuse the call that would cross the
ceiling and then stop, refuse to start with a missing key, record outages as ledger lines, report
wasted spend per adapter, and expose all of it over MCP. A sensible stack is openenrich's free
rungs first, then this for the paid ladder.

## Not in v1

No SMTP probing, phones, firmographics or CRM writes. No re-check of the CRM by the found address,
so a person who is in the CRM under a different name is not caught. A failed call is not repeated (a
speed limit is waited out, because a refused call costs nothing), and calls run one at a time,
so the ceiling and the ledger stay exact. A LinkedIn profile-URL adapter is specified in SPEC.md
section 10 and not built yet.

## Development

`npm test` runs everything (Node's built-in runner, no dependencies). `SPEC.md` is the design the
code is held to.

MIT licence.
