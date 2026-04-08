#!/usr/bin/env node
/**
 * content.js — fetch a URL and return readable text.
 *
 * Usage:
 *   content.js "https://example.com/page" [--dry-run] [--no-wait]
 *
 * Exit codes: 0 ok, 2 bad args, 3 URL policy reject, 4 transport unavailable,
 *             5 upstream error, 6 content not parseable, 7 rate-limit --no-wait
 */

import { parseContentArgs, loadEnv } from './lib/config.js';
import { requireTransport, makeAgent, checkTorHealth, parseSocksEndpoint, MODES } from './lib/transport.js';
import { enforceRateLimit } from './lib/rate-limit.js';
import { sanitize, installGlobalHandlers } from './lib/sanitize-error.js';
import { assertAllowed, UrlPolicyError } from './lib/url-policy.js';
import { fetchWithAgent } from './lib/fetch-with-agent.js';
import { extractContent } from './lib/extract-content.js';
import { readResponseBuffer } from './lib/read-response.js';
import iconvLite from 'iconv-lite';

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const BODY_CAP = 2 * 1024 * 1024; // 2 MiB
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
const ALLOWED_CONTENT_TYPES = ['text/html', 'application/xhtml+xml'];

installGlobalHandlers(process.exit);

const opts = parseContentArgs(process.argv);

if (!opts.url) {
  process.stderr.write('Usage: content.js "https://example.com" [--dry-run] [--no-wait]\n');
  process.exit(2);
}

// Validate URL before anything else
try {
  assertAllowed(opts.url);
} catch (err) {
  if (err instanceof UrlPolicyError) {
    process.stderr.write(`Error: URL rejected: ${err.message}\n`);
    process.exit(3);
  }
  throw err;
}

// Dry-run mode — read from fixture
if (opts.dryRun) {
  const { readFileSync, existsSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const base = dirname(fileURLToPath(import.meta.url));
  const fixturePath = join(base, 'test', 'fixtures', 'pages', 'article.html');
  if (!existsSync(fixturePath)) {
    process.stderr.write('Error: dry-run fixture not found at test/fixtures/pages/article.html\n');
    process.exit(5);
  }
  const html = readFileSync(fixturePath, 'utf8');
  const { title, text } = extractContent(html, opts.url);
  process.stdout.write(JSON.stringify({ title, url: opts.url, text }, null, 2) + '\n');
  process.exit(0);
}

const env = loadEnv();
const mode = requireTransport();

await enforceRateLimit(opts.noWait);

if (mode === MODES.SOCKS5H) {
  const { host, port } = parseSocksEndpoint(env.socksUrl, env.torHost, env.torPort);
  try {
    await checkTorHealth(host, port);
  } catch (err) {
    process.stderr.write(`Error: ${sanitize(err)}\n`);
    process.exit(4);
  }
}

/**
 * Fetch with manual redirect handling so we can re-validate each redirect target.
 */
async function fetchFollowingRedirects(url, agent) {
  let currentUrl = url;
  let redirectCount = 0;

  while (true) {
    let res;
    try {
      if (agent) {
        res = await fetchWithAgent(currentUrl, {
          agent: makeAgent(mode, env.socksUrl ?? undefined), // fresh agent per hop
          headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml',
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
          maxBytes: BODY_CAP,
        });
      } else {
        const raw = await fetch(currentUrl, {
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml',
          },
        });
        // Normalize to a common shape
        const isRedirect = raw.status >= 301 && raw.status <= 308;
        const location = raw.headers.get('location');
        const ct = raw.headers.get('content-type') ?? '';
        if (isRedirect) {
          res = { status: raw.status, ok: false, isRedirect: true, location, body: null };
        } else {
          const buf = await readResponseBuffer(raw, BODY_CAP);
          res = {
            status: raw.status,
            ok: raw.ok,
            isRedirect: false,
            contentType: ct,
            body: Buffer.from(buf),
          };
        }
      }
    } catch (err) {
      process.stderr.write(`Error: upstream request failed: ${sanitize(err)}\n`);
      process.exit(5);
    }

    // Handle redirects
    if ((res.status >= 301 && res.status <= 308) || res.isRedirect) {
      redirectCount++;
      if (redirectCount > MAX_REDIRECTS) {
        process.stderr.write('Error: too many redirects\n');
        process.exit(5);
      }
      const location = res.location ?? res.headers?.location;
      if (!location) {
        process.stderr.write('Error: redirect with no Location header\n');
        process.exit(5);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      try {
        assertAllowed(nextUrl);
      } catch (policyErr) {
        process.stderr.write(`Error: redirect target rejected by URL policy: ${policyErr.message}\n`);
        process.exit(3);
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!res.ok) {
      process.stderr.write(`Error: upstream returned HTTP ${res.status}\n`);
      process.exit(5);
    }

    return { res, finalUrl: currentUrl };
  }
}

const agent = makeAgent(mode, env.socksUrl ?? undefined);
const { res, finalUrl } = await fetchFollowingRedirects(opts.url, agent);

// Validate Content-Type
const contentType = (res.contentType ?? res.headers?.['content-type'] ?? '').toLowerCase();
const ctBase = contentType.split(';')[0].trim();
if (!ALLOWED_CONTENT_TYPES.includes(ctBase)) {
  process.stderr.write(`Error: unsupported content type: ${ctBase}\n`);
  process.exit(6);
}

// Charset from Content-Type header only (not from <meta charset> — chicken-and-egg for untrusted bytes)
let charset = 'utf-8';
const charsetMatch = contentType.match(/charset=([^\s;]+)/i);
if (charsetMatch) {
  charset = charsetMatch[1].replace(/"/g, '').trim();
}

// Decode body
let html;
try {
  if (!iconvLite.encodingExists(charset)) {
    process.stderr.write(`Error: unsupported charset: ${charset}\n`);
    process.exit(6);
  }
  html = iconvLite.decode(res.body, charset);
} catch {
  process.stderr.write(`Error: failed to decode body with charset ${charset}\n`);
  process.exit(6);
}

// Extract plain text
let extracted;
try {
  extracted = extractContent(html, finalUrl);
} catch {
  process.stderr.write('Error: content extraction failed\n');
  process.exit(6);
}

if (!extracted.text) {
  process.stderr.write('Error: no readable content found\n');
  process.exit(6);
}

process.stdout.write(JSON.stringify({
  title: extracted.title,
  url: finalUrl,
  text: extracted.text,
}, null, 2) + '\n');
