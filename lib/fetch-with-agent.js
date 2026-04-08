/**
 * fetch-with-agent.js — thin HTTP/HTTPS request wrapper that accepts a Node.js agent.
 *
 * Native fetch in Node.js (undici) does not support the `agent` option.
 * This wrapper uses node:http / node:https so that socks-proxy-agent works correctly.
 * Used only in socks5h transport mode.
 */

import * as http from 'node:http';
import * as https from 'node:https';

/**
 * Fetches a URL using the given Node.js http.Agent (e.g. SocksProxyAgent).
 * Returns a response-like object with { ok, status, headers, body, text() }.
 */
export function fetchWithAgent(urlString, { agent, headers = {}, signal, maxBytes }) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const lib = url.protocol === 'https:' ? https : http;

    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method: 'GET',
      agent,
      headers,
    };

    const req = lib.request(options, (res) => {
      const chunks = [];
      let total = 0;

      res.on('data', (chunk) => {
        total += chunk.length;
        if (maxBytes && total > maxBytes) {
          req.destroy(new Error('response body too large'));
          return;
        }
        chunks.push(chunk);
      });

      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: res.headers,
          body,
          text: () => body.toString('utf8'),
        });
      });

      res.on('error', reject);
    });

    req.on('error', reject);

    if (signal) {
      signal.addEventListener('abort', () => req.destroy(new Error('The operation was aborted due to timeout')));
    }

    req.end();
  });
}
