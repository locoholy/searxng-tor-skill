import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enforceRateLimit } from '../lib/rate-limit.js';

const STATE_FILE = join(tmpdir(), 'searxng-tor-skill.lastrun');

function resetState(ts) {
  if (ts === null) {
    try { unlinkSync(STATE_FILE); } catch {}
  } else {
    writeFileSync(STATE_FILE, String(ts), 'utf8');
  }
}

describe('rate-limit', () => {
  before(() => resetState(null));

  it('runs without error on first invocation (no state file)', async () => {
    resetState(null);
    await assert.doesNotReject(() => enforceRateLimit(false));
  });

  it('runs without error when enough time has passed', async () => {
    resetState(Date.now() - 5000);
    await assert.doesNotReject(() => enforceRateLimit(false));
  });

  it('exits 7 when --no-wait and gap not elapsed', async () => {
    resetState(Date.now());
    const origExit = process.exit;
    let exitCode = null;
    process.exit = (code) => { exitCode = code; throw new Error('exit:' + code); };
    try {
      await enforceRateLimit(true);
    } catch (e) {
      if (!e.message?.startsWith('exit:')) throw e;
    } finally {
      process.exit = origExit;
    }
    assert.equal(exitCode, 7);
  });
});
