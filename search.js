#!/usr/bin/env node
/**
 * search.js — SearXNG search via Tor transport.
 *
 * Usage:
 *   search.js "query" [-n N] [--category C] [--time-range T] [--lang L] [--dry-run] [--no-wait]
 *
 * Exit codes: 0 ok, 2 bad args, 4 transport unavailable, 5 upstream error, 7 rate-limit --no-wait
 */

import { parseSearchArgs, loadEnv } from './lib/config.js';
import { detectMode, requireTransport, makeAgent, checkTorHealth, parseSocksEndpoint, isLoopbackHttpUrl, MODES } from './lib/transport.js';
import { enforceRateLimit } from './lib/rate-limit.js';
import { sanitize, installGlobalHandlers } from './lib/sanitize-error.js';
import { fetchWithAgent } from './lib/fetch-with-agent.js';
import { normalizeResults, buildSearchUrl } from './lib/search-core.js';
import { readResponseBuffer } from './lib/read-response.js';

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const BODY_CAP = 512 * 1024; // 512 KiB
const TIMEOUT_MS = 15_000;

installGlobalHandlers(process.exit);

const opts = parseSearchArgs(process.argv);

if (!opts.query) {
  process.stderr.write('Usage: search.js "query" [-n N] [--category C] [--time-range T] [--lang L] [--dry-run]\n');
  process.exit(2);
}

// Dry-run mode — read from fixture
if (opts.dryRun) {
  const { readFileSync, existsSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const base = dirname(fileURLToPath(import.meta.url));
  const fixturePath = join(base, 'test', 'fixtures', 'searxng', 'results.json');
  if (!existsSync(fixturePath)) {
    process.stderr.write('Error: dry-run fixture not found at test/fixtures/searxng/results.json\n');
    process.exit(5);
  }
  process.stdout.write(readFileSync(fixturePath, 'utf8'));
  process.exit(0);
}

const env = loadEnv();
const localSearxngHop = isLoopbackHttpUrl(env.searxngUrl);
const detectedMode = detectMode();
const mode = localSearxngHop ? null : (detectedMode ? requireTransport() : null);

if (!localSearxngHop && !mode) {
  process.stderr.write(
    'Error: no transport configured.\n' +
    'Run via ./bin/tor-search, set SOCKS_URL=socks5h://127.0.0.1:9050, or point SEARXNG_URL at a local self-hosted instance.\n'
  );
  process.exit(4);
}

await enforceRateLimit(opts.noWait);

// For a bundled local self-hosted SearXNG, the hop from search.js to SEARXNG_URL
// stays on loopback; SearXNG itself handles Tor-routed upstream search traffic.
// Health checks are only needed when this process is responsible for transport.
if (mode === MODES.SOCKS5H) {
  const { host, port } = parseSocksEndpoint(env.socksUrl, env.torHost, env.torPort);
  try {
    await checkTorHealth(host, port);
  } catch (err) {
    process.stderr.write(`Error: ${sanitize(err)}\n`);
    process.exit(4);
  }
}

const url = buildSearchUrl(env.searxngUrl, opts);

const agent = mode ? makeAgent(mode, env.socksUrl ?? undefined) : null;
const reqHeaders = { 'User-Agent': USER_AGENT, 'Accept': 'application/json' };

let res;
try {
  if (agent) {
    // socks5h mode: use node:http/https with SocksProxyAgent
    res = await fetchWithAgent(url.toString(), {
      agent,
      headers: reqHeaders,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      maxBytes: BODY_CAP,
    });
  } else {
    // torsocks mode: native fetch (torsocks wraps at OS level)
    const raw = await fetch(url.toString(), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: reqHeaders,
    });
    const buf = await readResponseBuffer(raw, BODY_CAP);
    res = { ok: raw.ok, status: raw.status, text: () => buf.toString('utf8') };
  }
} catch (err) {
  process.stderr.write(`Error: upstream request failed: ${sanitize(err)}\n`);
  process.exit(5);
}

if (!res.ok) {
  process.stderr.write(`Error: SearXNG returned HTTP ${res.status}\n`);
  process.exit(5);
}

const body = res.text();

let data;
try {
  data = JSON.parse(body);
} catch {
  process.stderr.write('Error: SearXNG returned invalid JSON\n');
  process.exit(5);
}

const results = normalizeResults(data, opts.n);

process.stdout.write(JSON.stringify(results, null, 2) + '\n');
