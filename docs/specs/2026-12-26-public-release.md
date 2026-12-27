# Public release: verified-email-finder

**What it is for.** You have a list of people and no emails. You run it on your own provider
accounts and you get a list of verified emails, for less than a platform's per-action price.

**In scope**
1. The name says what you get. The command, package, MCP server, cache folder and file markers use it.
2. A bad key stops the run on every provider, whatever status it answers with.
3. An address in another person's column (`Owner Email`, `Manager Email`) is not the lead's address.
4. When the verifier is down, the tool stops buying answers it cannot verify.
5. People who already had an email get their own file, so they are not mistaken for failures.
6. A column of yours is never overwritten.
7. Every provider listed in the README is proven on a real account before the repo goes public.
8. A provider's speed limit is waited out, so free accounts work.
9. Prospeo is out. Its free API found no one in nine lookups, so it could not be proven.

**Not in scope.** New providers, phone numbers, CRM writes, exit codes for capped runs.

**Gate for each change.** `npm test`, `npm run demo` and `npm run demo:dry`.
