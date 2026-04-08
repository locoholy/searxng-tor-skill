/**
 * rate-limit.js — enforces a minimum gap between consecutive invocations.
 *
 * Uses os.tmpdir() to store the last-run timestamp.
 * Sleeps until the gap is satisfied (unless --no-wait, then exits 7).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STATE_FILE = join(tmpdir(), 'searxng-tor-skill.lastrun');
const MIN_GAP_MS = 1000;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function enforceRateLimit(noWait = false) {
  let last = 0;
  try {
    last = parseInt(readFileSync(STATE_FILE, 'utf8'), 10) || 0;
  } catch {
    // first run — no file yet
  }

  const now = Date.now();
  const elapsed = now - last;

  if (elapsed < MIN_GAP_MS) {
    const wait = MIN_GAP_MS - elapsed;
    if (noWait) {
      process.stderr.write(`Rate limit: ${wait}ms remaining. Use without --no-wait to sleep instead.\n`);
      process.exit(7);
    }
    await sleep(wait);
  }

  writeFileSync(STATE_FILE, String(Date.now()), 'utf8');
}
