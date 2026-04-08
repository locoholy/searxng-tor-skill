import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSearchArgs, parseContentArgs } from '../lib/config.js';

describe('parseSearchArgs', () => {
  it('parses a bare query', () => {
    const o = parseSearchArgs(['node', 'search.js', 'ethereum']);
    assert.equal(o.query, 'ethereum');
    assert.equal(o.n, 5);
    assert.equal(o.dryRun, false);
  });

  it('parses -n flag', () => {
    const o = parseSearchArgs(['node', 'search.js', 'ethereum', '-n', '8']);
    assert.equal(o.n, 8);
  });

  it('caps -n at 10', () => {
    const o = parseSearchArgs(['node', 'search.js', 'q', '-n', '99']);
    assert.equal(o.n, 10);
  });

  it('parses --dry-run', () => {
    const o = parseSearchArgs(['node', 'search.js', 'q', '--dry-run']);
    assert.equal(o.dryRun, true);
  });

  it('parses --category and --time-range', () => {
    const o = parseSearchArgs(['node', 'search.js', 'q', '--category', 'news', '--time-range', 'month']);
    assert.equal(o.category, 'news');
    assert.equal(o.timeRange, 'month');
  });
});

describe('parseContentArgs', () => {
  it('parses a bare URL', () => {
    const o = parseContentArgs(['node', 'content.js', 'https://example.com']);
    assert.equal(o.url, 'https://example.com');
    assert.equal(o.dryRun, false);
  });

  it('parses --dry-run and --no-wait', () => {
    const o = parseContentArgs(['node', 'content.js', 'https://example.com', '--dry-run', '--no-wait']);
    assert.equal(o.dryRun, true);
    assert.equal(o.noWait, true);
  });
});
