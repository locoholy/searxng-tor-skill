/**
 * config.js — CLI argument parser and environment config loader.
 */

export function parseSearchArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    query: null,
    n: 5,
    category: 'general',
    timeRange: null,
    lang: 'en-US',
    dryRun: false,
    noWait: false,
  };

  let i = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === '--dry-run') { opts.dryRun = true; i++; }
    else if (a === '--no-wait') { opts.noWait = true; i++; }
    else if (a === '-n') { opts.n = Math.min(parseInt(args[++i], 10) || 5, 10); i++; }
    else if (a === '--category') { opts.category = args[++i]; i++; }
    else if (a === '--time-range') { opts.timeRange = args[++i]; i++; }
    else if (a === '--lang') { opts.lang = args[++i]; i++; }
    else if (!opts.query && !a.startsWith('-')) { opts.query = a; i++; }
    else { i++; }
  }

  return opts;
}

export function parseContentArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    url: null,
    dryRun: false,
    noWait: false,
  };

  let i = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === '--dry-run') { opts.dryRun = true; i++; }
    else if (a === '--no-wait') { opts.noWait = true; i++; }
    else if (!opts.url && !a.startsWith('-')) { opts.url = a; i++; }
    else { i++; }
  }

  return opts;
}

export function loadEnv() {
  return {
    searxngUrl: process.env.SEARXNG_URL ?? 'http://localhost:8080',
    socksUrl: process.env.SOCKS_URL ?? null,
    torHost: process.env.TOR_HOST ?? '127.0.0.1',
    torPort: parseInt(process.env.TOR_PORT ?? '9050', 10),
  };
}
