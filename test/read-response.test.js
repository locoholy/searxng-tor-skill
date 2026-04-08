import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readResponseBuffer } from '../lib/read-response.js';

describe('readResponseBuffer', () => {
  it('reads a small response body', async () => {
    const response = new Response('hello');
    const body = await readResponseBuffer(response, 1024);
    assert.equal(body.toString('utf8'), 'hello');
  });

  it('returns an empty buffer when the response has no body', async () => {
    const response = new Response(null, { status: 204 });
    const body = await readResponseBuffer(response, 1024);
    assert.equal(body.length, 0);
  });

  it('rejects when the body exceeds the configured cap', async () => {
    const response = new Response('x'.repeat(2048));
    await assert.rejects(() => readResponseBuffer(response, 1024), /response body too large/);
  });
});
