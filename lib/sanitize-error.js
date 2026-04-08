/**
 * sanitize-error.js — strips sensitive data from error messages before output.
 *
 * Rules:
 * - keep only scheme + host from any URL
 * - remove query strings and paths entirely
 * - never include search terms
 * - prefer high-level error class names
 */

const URL_RE = /https?:\/\/[^\s"']+/gi;

export function sanitize(err) {
  const msg = typeof err === 'string' ? err : (err?.message ?? String(err));
  const cleaned = msg.replace(URL_RE, (m) => {
    try {
      const u = new URL(m);
      return `${u.protocol}//${u.hostname}`;
    } catch {
      return '[url]';
    }
  });
  // Remove anything that looks like a raw query string outside of a URL
  return cleaned.replace(/\?[^\s]*/g, '').trim();
}

export function installGlobalHandlers(exitFn) {
  process.on('uncaughtException', (err) => {
    process.stderr.write(`Error: ${sanitize(err)}\n`);
    exitFn(1);
  });
  process.on('unhandledRejection', (reason) => {
    process.stderr.write(`Error: ${sanitize(reason)}\n`);
    exitFn(1);
  });
}
