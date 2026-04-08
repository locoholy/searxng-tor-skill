/**
 * transport.js — transport mode detection and health checking.
 *
 * Two modes:
 *   torsocks: process is wrapped by torsocks --isolate (Linux/BSD production)
 *   socks5h:  explicit SOCKS5 with remote DNS and per-request user:pass isolation (dev fallback)
 *
 * Detection:
 *   - If SOCKS_URL env var is set → socks5h mode
 *   - If LD_PRELOAD contains 'torsocks' → torsocks mode
 *   - If DYLD_INSERT_LIBRARIES contains 'torsocks' → torsocks mode
 *   - If TORSOCKS_CONF_FILE is set → torsocks mode
 *   - Otherwise → exit 4 with a clear message
 *
 * Health check: attempts a TCP connect to the Tor SOCKS port before the first real request.
 */

import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { SocksProxyAgent } from 'socks-proxy-agent';

export const MODES = { TORSOCKS: 'torsocks', SOCKS5H: 'socks5h' };
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export function detectMode(env = process.env) {
  if (env.SOCKS_URL) return MODES.SOCKS5H;
  if (env.LD_PRELOAD?.includes('torsocks')) return MODES.TORSOCKS;
  if (env.DYLD_INSERT_LIBRARIES?.includes('torsocks')) return MODES.TORSOCKS;
  if (env.TORSOCKS_CONF_FILE) return MODES.TORSOCKS;
  // Allow explicit override for testing
  if (env.TRANSPORT_MODE === 'torsocks') return MODES.TORSOCKS;
  if (env.TRANSPORT_MODE === 'socks5h') return MODES.SOCKS5H;
  return null;
}

export function parseSocksEndpoint(socksUrl, fallbackHost = '127.0.0.1', fallbackPort = 9050) {
  if (!socksUrl) {
    return { host: fallbackHost, port: fallbackPort };
  }

  const url = new URL(socksUrl);
  return {
    host: url.hostname || fallbackHost,
    port: parseInt(url.port || String(fallbackPort), 10),
  };
}

export function isLoopbackHttpUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return false;
    }

    const normalizedHost = url.hostname.replace(/\.$/, '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
    return LOOPBACK_HOSTS.has(normalizedHost);
  } catch {
    return false;
  }
}

export async function checkTorHealth(host = '127.0.0.1', port = 9050, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`Tor SOCKS not reachable at ${host}:${port} (timeout ${timeoutMs}ms)`));
    }, timeoutMs);

    sock.once('connect', () => {
      clearTimeout(timer);
      sock.destroy();
      resolve();
    });
    sock.once('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Tor SOCKS not reachable at ${host}:${port}: ${err.code ?? err.message}`));
    });
  });
}

/**
 * Returns a SocksProxyAgent for socks5h mode, or null for torsocks mode.
 * In socks5h mode each call generates a unique user:pass for stream isolation.
 * In torsocks mode returns null — torsocks handles transport at OS level.
 */
export function makeAgent(mode, socksUrl = 'socks5h://127.0.0.1:9050') {
  if (mode === MODES.SOCKS5H) {
    const id = randomUUID();
    const url = new URL(socksUrl);
    const agentUrl = `socks5h://u${id}:p${id}@${url.hostname}:${url.port || 9050}`;
    return new SocksProxyAgent(agentUrl);
  }
  return null;
}

export function requireTransport(env = process.env) {
  const mode = detectMode(env);
  if (!mode) {
    process.stderr.write(
      'Error: no transport configured.\n' +
      'Run via ./bin/tor-search (torsocks mode) or set SOCKS_URL=socks5h://127.0.0.1:9050 (dev mode).\n'
    );
    process.exit(4);
  }

  if (mode === MODES.TORSOCKS && process.platform === 'darwin' && env.SEARXNG_TOR_ALLOW_UNVALIDATED_TORSOCKS !== '1') {
    process.stderr.write(
      'Error: torsocks mode is not considered validated on macOS in this repo.\n' +
      'Use local self-hosted search.js directly for bundled SearXNG access, and use SOCKS_URL=socks5h://127.0.0.1:9050 for content.js instead.\n'
    );
    process.exit(4);
  }

  return mode;
}
