import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitize } from '../lib/sanitize-error.js';

describe('sanitize', () => {
  it('strips query string from URL', () => {
    const out = sanitize('Fetch failed for https://example.com/search?q=private+query&token=abc');
    assert(!out.includes('private+query'), 'must not include query');
    assert(!out.includes('token=abc'), 'must not include token');
    assert(out.includes('https://example.com'), 'must keep host');
  });

  it('strips path from URL', () => {
    const out = sanitize('Error: https://evil.com/path/to/secret');
    assert(!out.includes('/path/to/secret'), 'must not include path');
  });

  it('handles an Error object', () => {
    const err = new Error('Connection refused: https://127.0.0.1:9050/api?key=secret');
    const out = sanitize(err);
    assert(!out.includes('key=secret'));
    assert(out.includes('127.0.0.1'));
  });

  it('passes through plain messages without URLs', () => {
    const out = sanitize('Timeout waiting for connection');
    assert.equal(out, 'Timeout waiting for connection');
  });

  it('handles multiple URLs in one message', () => {
    const out = sanitize('Redirect from https://a.com/path?q=1 to https://b.com/path?q=2');
    assert(!out.includes('q=1'));
    assert(!out.includes('q=2'));
    assert(out.includes('https://a.com'));
    assert(out.includes('https://b.com'));
  });
});
