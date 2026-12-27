import { relative } from 'node:path';
import { prepare, execute, Refusal } from './run.js';

export const USAGE = `verified-email-finder enrich <leads.csv> --providers <finder,...> --verify <verifier> [options]

  --providers a,b,c   finder adapters; run cheapest first (leadmagic, hunter, apollo)
  --verify name       verifier adapter, required (millionverifier)
  --crm name          suppress people already in this CRM before any spend (hubspot)
  --max-cost N        hard ceiling in dollars per run; the call that would cross it is
                      refused. Required for a real run unless you pass --no-ceiling.
                      A re-run gets a fresh budget; ledger.json sums spend across runs
  --dry-run           no paid calls; CRM + cache only, projects best and worst spend
  --out dir           where enriched.csv, skipped-in-crm.csv, unresolved.csv, ledger.json go (.)
  --cache path        answer cache (.verified-email-finder/cache.json)
  --fresh             ignore cached answers (re-buys them)
  --overwrite         replace output files in --out that verified-email-finder did not write
  --refind            also enrich rows whose email cell already holds an address (skipped by
                      default; a cell without @, such as N/A or -, is treated as blank)
  --prices file.json  override per-call prices, e.g. {"hunter": 0.024}
  --replay dir        use recorded responses instead of the network (no keys needed)

The CSV needs first name, last name and domain columns; export headers such as First Name,
Last Name, Company Domain, Website and Work Email are accepted as they are.

Keys come from the environment: LEADMAGIC_API_KEY, HUNTER_API_KEY,
APOLLO_API_KEY, MILLIONVERIFIER_API_KEY, HUBSPOT_ACCESS_TOKEN.
Exit codes: 0 done, 2 refused at start (nothing spent), 130 stopped with
Ctrl-C (everything saved), 1 crash.
`;

const FLAGS = { providers: 'providers', verify: 'verify', crm: 'crm', 'max-cost': 'maxCost', out: 'out', cache: 'cache', prices: 'prices', replay: 'replay' };
const BOOLS = { 'dry-run': 'dryRun', fresh: 'fresh', 'no-ceiling': 'noCeiling', overwrite: 'overwrite', refind: 'refind' };

export function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a.startsWith('--')) {
      const k = a.slice(2);
      if (BOOLS[k]) opts[BOOLS[k]] = true;
      else if (FLAGS[k]) {
        const v = argv[++i];
        if (!v?.trim() || v.startsWith('--')) throw new Refusal(`${a} needs a value`);
        opts[FLAGS[k]] = v;
      }
      else throw new Refusal(`unknown flag ${a}`);
    } else opts._.push(a);
  }
  return opts;
}

export async function main(argv, { env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  // First Ctrl-C: finish the in-flight call (a speed-limit wait ends at once), save everything, exit 130. Second: leave now
  // (the cache and attempts journal are already on disk).
  const stop = new AbortController();
  const onSigint = () => {
    if (stop.signal.aborted) process.exit(130);
    stop.abort();
    stderr.write('\ninterrupt received: finishing the in-flight call and saving; Ctrl-C again to leave now\n');
  };
  let p;
  try {
    const opts = parseArgs(argv);
    if (opts.help || !opts._.length) { stdout.write(USAGE); return opts.help ? 0 : 2; }
    const [cmd, csv] = opts._;
    if (cmd !== 'enrich') throw new Refusal(`unknown command "${cmd}"`);
    p = prepare({ ...opts, csv, warn: (m) => stderr.write(`warning: ${m}\n`), notify: (m) => stderr.write(`${m}\n`), signal: stop.signal }, env);
  } catch (e) {
    if (e instanceof Refusal) { stderr.write(`refused: ${e.message}\n`); return 2; }
    throw e;
  }
  if (p.noCeiling && !p.dryRun) stderr.write('warning: --no-ceiling: nothing caps spend on this run\n');
  process.on('SIGINT', onSigint);
  let out;
  try {
    out = await execute(p, { display: (x) => relative(process.cwd(), x) || '.', shouldStop: () => stop.signal.aborted });
  } finally {
    process.off('SIGINT', onSigint);
  }
  stdout.write(out.summary);
  if (out.result.ledger.run.interrupted) {
    const l = out.result.ledger;
    stderr.write(`interrupted: saved ${l.attempts.length} attempts ($${l.totals.spent.toFixed(4)} spent) to ${out.paths.ledger}; every paid answer is in the cache; re-run the same command to continue\n`);
    return 130;
  }
  return 0;
}
