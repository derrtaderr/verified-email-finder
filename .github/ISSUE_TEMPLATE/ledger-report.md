---
name: Ledger report
about: Share run totals (no people, no rows) so the adapters and defaults improve
title: "ledger report: <list size> rows"
---

Paste only these fields from `ledger.json`. Never paste `attempts`, rows or addresses.

```json
{
  "run": { "mode": "", "dryRun": false, "maxCost": null, "finders": [], "verifier": "", "crm": null, "capped": false },
  "totals": {},
  "byAdapter": {}
}
```

Anything that surprised you:
