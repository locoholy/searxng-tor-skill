import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertAllowed, UrlPolicyError } from '../lib/url-policy.js';

function blocks(url) {
  assert.throws(() => assertAllowed(url), UrlPolicyError, `expected ${url} to be blocked`);
}

function allows(url) {
  assert.doesNotThrow(() => assertAllowed(url), `expected ${url} to be allowed`);
}

describe('url-policy: allowed URLs', () => {
  it('allows https public', () => allows('https://example.com/path?q=1'));
  it('allows http public', () => allows('http://searxng.org/search'));
  it('allows IP that is public', () => allows('https://8.8.8.8/'));
});

describe('url-policy: blocked schemes', () => {
  it('blocks file://', () => blocks('file:///etc/passwd'));
  it('blocks ftp://', () => blocks('ftp://example.com'));
  it('blocks javascript:', () => blocks('javascript:alert(1)'));
});

describe('url-policy: localhost variants', () => {
  it('blocks localhost', () => blocks('http://localhost/'));
  it('blocks localhost with port', () => blocks('http://localhost:8080/'));
  it('blocks 127.0.0.1', () => blocks('http://127.0.0.1/'));
  it('blocks 127.x.x.x', () => blocks('http://127.255.255.255/'));
  it('blocks ::1', () => blocks('http://[::1]/'));
});

describe('url-policy: RFC1918', () => {
  it('blocks 10.0.0.0', () => blocks('http://10.0.0.0/'));
  it('blocks 10.255.255.255', () => blocks('http://10.255.255.255/'));
  it('blocks 172.16.0.1', () => blocks('http://172.16.0.1/'));
  it('blocks 172.31.255.255', () => blocks('http://172.31.255.255/'));
  it('allows 172.32.0.1 (outside range)', () => allows('http://172.32.0.1/'));
  it('blocks 192.168.1.1', () => blocks('http://192.168.1.1/'));
});

describe('url-policy: link-local', () => {
  it('blocks 169.254.1.1', () => blocks('http://169.254.1.1/'));
  it('blocks fe80::1', () => blocks('http://[fe80::1]/'));
});

describe('url-policy: ULA and multicast', () => {
  it('blocks fc00::1', () => blocks('http://[fc00::1]/'));
  it('blocks fd12::1', () => blocks('http://[fd12::1]/'));
  it('blocks ff02::1', () => blocks('http://[ff02::1]/'));
  it('blocks 224.0.0.1', () => blocks('http://224.0.0.1/'));
});

describe('url-policy: special hostnames', () => {
  it('blocks *.local', () => blocks('http://printer.local/'));
  it('blocks *.internal', () => blocks('http://api.internal/'));
  it('blocks *.onion', () => blocks('http://somesite.onion/'));
});

describe('url-policy: adversarial encodings', () => {
  it('blocks decimal integer 127.0.0.1 → 2130706433', () => blocks('http://2130706433/'));
  it('blocks IPv4-mapped ::ffff:127.0.0.1', () => blocks('http://[::ffff:127.0.0.1]/'));
  it('blocks IPv4-mapped ::ffff:7f00:0001', () => blocks('http://[::ffff:7f00:0001]/'));
  it('blocks 0.0.0.0', () => blocks('http://0.0.0.0/'));
  it('blocks trailing-dot localhost variant', () => blocks('http://localhost./'));
  it('blocks 10.0.0.0 with trailing dot', () => blocks('http://10.0.0.1./'));
});
