/**
 * url-policy.js — allow/deny policy for outbound URLs.
 *
 * Blocks:
 * - non-http/https schemes
 * - localhost variants
 * - 127.0.0.0/8
 * - ::1
 * - RFC1918: 10/8, 172.16/12, 192.168/16
 * - link-local: 169.254.0.0/16, fe80::/10
 * - ULA: fc00::/7
 * - 0.0.0.0/8
 * - multicast: 224.0.0.0/4, ff00::/8
 * - .local, .internal, .onion hostnames
 *
 * Handles adversarial encodings: decimal IP, hex, octal, IPv4-mapped IPv6,
 * trailing dots, uppercase.
 */

import { isIP } from 'node:net';

const BLOCKED_SUFFIXES = ['.local', '.internal', '.onion', '.localhost'];

// Parse IPv4 from various encodings (decimal, hex, octal, dotted)
function parseIPv4Parts(str) {
  const parts = str.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => {
    if (/^0x[0-9a-f]+$/i.test(p)) return parseInt(p, 16);
    if (/^0[0-9]+$/.test(p)) return parseInt(p, 8);
    return parseInt(p, 10);
  });
  if (nums.some((n) => isNaN(n) || n < 0 || n > 255)) return null;
  return nums;
}

// Handle single-integer IP notation (e.g. 2130706433 → 127.0.0.1)
function expandIntegerIP(str) {
  const n = Number(str);
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) return null;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function isBlockedIPv4(hostname) {
  // Strip trailing dot
  const h = hostname.replace(/\.$/, '').toLowerCase();

  let parts = parseIPv4Parts(h);
  if (!parts) parts = expandIntegerIP(h);
  if (!parts) return false;

  const [a, b, c] = parts;

  if (a === 10) return true;                          // 10/8
  if (a === 127) return true;                         // 127.0.0.0/8
  if (a === 0) return true;                           // 0.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true;  // 172.16/12
  if (a === 192 && b === 168) return true;            // 192.168/16
  if (a === 169 && b === 254) return true;            // link-local
  if (a >= 224 && a <= 239) return true;              // multicast
  if (a === 255) return true;                         // broadcast
  return false;
}

function isBlockedIPv6(hostname) {
  const h = hostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();

  if (h === '::1') return true;
  if (h === '::') return true;

  // IPv4-mapped: ::ffff:x.x.x.x or ::ffff:xxxxxxxx
  if (h.startsWith('::ffff:')) {
    const rest = h.slice(7);
    // Could be dotted-decimal
    const parts = parseIPv4Parts(rest);
    if (parts) return isBlockedIPv4(rest);
    // Could be hex pair
    const n = parseInt(rest.replace(':', ''), 16);
    if (!isNaN(n)) {
      const a = (n >>> 24) & 0xff;
      const b = (n >>> 16) & 0xff;
      const c = (n >>> 8) & 0xff;
      return isBlockedIPv4(`${a}.${b}.${c}.${n & 0xff}`);
    }
  }

  // ULA: fc00::/7 (fc and fd prefixes)
  if (h.startsWith('fc') || h.startsWith('fd')) return true;

  // Link-local: fe80::/10
  if (h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb')) return true;

  // Multicast: ff00::/8
  if (h.startsWith('ff')) return true;

  return false;
}

export class UrlPolicyError extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'UrlPolicyError';
  }
}

export function assertAllowed(urlString) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new UrlPolicyError('invalid URL');
  }

  const scheme = parsed.protocol;
  if (scheme !== 'http:' && scheme !== 'https:') {
    throw new UrlPolicyError(`blocked scheme: ${scheme}`);
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');

  // Blocked suffixes
  for (const suffix of BLOCKED_SUFFIXES) {
    if (hostname === suffix.slice(1) || hostname.endsWith(suffix)) {
      throw new UrlPolicyError(`blocked hostname suffix: ${suffix}`);
    }
  }

  if (hostname === 'localhost') {
    throw new UrlPolicyError('blocked: localhost');
  }

  const ipVersion = isIP(hostname.replace(/^\[/, '').replace(/\]$/, ''));

  if (ipVersion === 4) {
    if (isBlockedIPv4(hostname)) {
      throw new UrlPolicyError('blocked: private or reserved IPv4 address');
    }
  } else if (ipVersion === 6) {
    if (isBlockedIPv6(hostname)) {
      throw new UrlPolicyError('blocked: private or reserved IPv6 address');
    }
  } else {
    // Not a raw IP — still check for integer-notation IPv4 disguised as hostname
    if (/^\d+$/.test(hostname) && isBlockedIPv4(hostname)) {
      throw new UrlPolicyError('blocked: private address in integer notation');
    }
  }
}
