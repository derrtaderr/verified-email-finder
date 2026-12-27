---
name: verified-email-finder metrics
read_by: the pre-ship check (verifies the instrumentation below exists), and the maintainer's weekly review once public
status: current
---
# Metrics: verified-email-finder

The tool has no telemetry by design (the user's keys, the user's machine, nothing phones home), so
every number below is either written locally by the tool or volunteered by the user.

## Activation event

**A first live (non-replay) run that writes at least one row to `enriched.csv`.**

- Instrumented locally: `ledger.json` carries `run.mode` (`live` or `replay`), `run.dryRun`, and
  `totals.enriched`. Activation is `run.mode == "live" && !run.dryRun && totals.enriched >= 1`.
- Measured by us: the "Ledger report" issue template (`.github/ISSUE_TEMPLATE/ledger-report.md`)
  asks for `run.mode`, `totals` and `byAdapter` only, no rows and no people. A filed report with
  `mode: live` and `enriched >= 1` counts as one activated user. The README's real-runs section
  points users at it.

## Leading indicators (while private, then public)

| Number | Source | Week-one target once public |
|---|---|---|
| Clean-clone demo success | `npm test` + `npm run demo` exit 0 on a fresh clone (checked in the PR report) | 100% |
| Stars / clones | GitHub traffic API | read, no target |
| Ledger reports with `mode: live` | issue template | 3 |
| Reported `totals.wasted / totals.spent` | issue template | read; this is the blog exhibit |
| Outage lines reported per adapter | issue template `byAdapter.*.errors` | any non-zero means adapter drift, fix within a week |

## North star

Verified rows written per dollar spent, as reported in ledger reports (`totals.enriched / totals.spent`).
