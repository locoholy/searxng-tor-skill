/**
 * Tests for search path: normalization logic (unit) + CLI exits (child process).
 * No Tor daemon required. No live network.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalizeResults, buildSearchUrl } from '../lib/search-core.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const SEARCH_JS = join(__dir, '..', 'search.js');
const RATE_LIMIT_STATE_FILE = join(tmpdir(), 'searxng-tor-skill.lastrun');

function resetRateLimitWindow() {
  writeFileSync(RATE_LIMIT_STATE_FILE, String(Date.now() - 5000), 'utf8');
}

function runNode(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

function runNodeSync(args, env) {
  return spawnSync(process.execPath, args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// ── Unit tests (no network, no child process) ─────────────────────────────────

describe('normalizeResults', () => {
  const raw = {
    results: Array.from({ length: 15 }, (_, i) => ({
      title: `Title ${i}`,
      url: `https://r${i}.example.com`,
      content: `Snippet ${i}`,
      engine: 'google',
      category: 'general',
    })),
  };

  it('returns at most 10 results regardless of n', () => {
    assert.equal(normalizeResults(raw, 99).length, 10);
  });

  it('respects n when n < 10', () => {
    assert.equal(normalizeResults(raw, 3).length, 3);
  });

  it('maps fields correctly', () => {
    const [r] = normalizeResults(raw, 1);
    assert.equal(r.title, 'Title 0');
    assert.equal(r.url, 'https://r0.example.com');
    assert.equal(r.snippet, 'Snippet 0');
    assert.equal(r.engine, 'google');
    assert.equal(r.category, 'general');
  });

  it('handles missing fields gracefully', () => {
    const [r] = normalizeResults({ results: [{}] }, 1);
    assert.equal(r.title, '');
    assert.equal(r.url, '');
    assert.equal(r.snippet, '');
  });

  it('handles empty results array', () => {
    assert.deepEqual(normalizeResults({ results: [] }, 5), []);
  });

  it('handles missing results key', () => {
    assert.deepEqual(normalizeResults({}, 5), []);
  });
});

describe('buildSearchUrl', () => {
  it('sets required params', () => {
    const url = buildSearchUrl('http://localhost:8080', { query: 'ethereum', lang: 'en-US', category: 'general' });
    assert.equal(url.searchParams.get('q'), 'ethereum');
    assert.equal(url.searchParams.get('format'), 'json');
    assert.equal(url.searchParams.get('language'), 'en-US');
    assert.equal(url.searchParams.get('categories'), 'general');
  });

  it('omits time_range when not set', () => {
    const url = buildSearchUrl('http://localhost:8080', { query: 'q' });
    assert(!url.searchParams.has('time_range'));
  });

  it('includes time_range when set', () => {
    const url = buildSearchUrl('http://localhost:8080', { query: 'q', timeRange: 'month' });
    assert.equal(url.searchParams.get('time_range'), 'month');
  });
});

// ── CLI exit-code tests (child process, no network needed) ────────────────────

describe('search.js CLI exits', () => {
  it('exits 2 when no query provided', () => {
    const result = runNodeSync([SEARCH_JS], {
      ...process.env,
      TRANSPORT_MODE: 'torsocks',
    });
    assert.equal(result.status, 2);
  });

  it('exits 4 when no transport configured', () => {
    const env = { ...process.env };
    delete env.TRANSPORT_MODE;
    delete env.SOCKS_URL;
    delete env.LD_PRELOAD;
    delete env.TORSOCKS_CONF_FILE;
    env.SEARXNG_URL = 'https://example.com';
    const result = runNodeSync([SEARCH_JS, 'query'], env);
    assert.equal(result.status, 4);
  });

  it('returns correct dry-run fixture output', () => {
    const out = execFileSync(process.execPath, [SEARCH_JS, 'ethereum', '--dry-run'], {
      env: { ...process.env, TRANSPORT_MODE: 'torsocks' },
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out);
    assert(Array.isArray(parsed));
    assert(parsed[0].title);
    assert(parsed[0].url);
  });

  it('allows a direct local hop to self-hosted SearXNG without transport env', async () => {
    const server = createServer((req, res) => {
      if (req.url?.startsWith('/search?')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          results: [
            {
              title: 'Local',
              url: 'https://example.com',
              content: 'loopback result',
              engine: 'test',
              category: 'general',
            },
          ],
        }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : null;
    assert(port, 'server must expose a port');

    resetRateLimitWindow();

    const env = { ...process.env, SEARXNG_URL: `http://127.0.0.1:${port}` };
    delete env.TRANSPORT_MODE;
    delete env.SOCKS_URL;
    delete env.LD_PRELOAD;
    delete env.TORSOCKS_CONF_FILE;

    const result = await runNode([SEARCH_JS, 'local-hop'], env);
    server.close();

    assert.equal(result.code, 0);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed[0].title, 'Local');
  });

  it('enforces the body cap in the direct local/native-fetch path', async () => {
    const largeJson = JSON.stringify({
      results: [
        {
          title: 'Huge',
          url: 'https://example.com',
          content: 'x'.repeat(600 * 1024),
          engine: 'test',
          category: 'general',
        },
      ],
    });

    const server = createServer((req, res) => {
      if (req.url?.startsWith('/search?')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(largeJson);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : null;
    assert(port, 'server must expose a port');

    resetRateLimitWindow();

    const result = await runNode([SEARCH_JS, 'oversized-body'], {
      ...process.env,
      SEARXNG_URL: `http://127.0.0.1:${port}`,
    });

    server.close();

    const code = result.code;
    assert.equal(code, 5);
    assert.match(result.stderr, /response body too large/);
  });
});
