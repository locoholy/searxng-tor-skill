import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectMode, parseSocksEndpoint, isLoopbackHttpUrl, MODES } from '../lib/transport.js';

describe('detectMode', () => {
  it('returns socks5h when SOCKS_URL is set', () => {
    assert.equal(detectMode({ SOCKS_URL: 'socks5h://127.0.0.1:9050' }), MODES.SOCKS5H);
  });

  it('returns torsocks when LD_PRELOAD contains torsocks', () => {
    assert.equal(detectMode({ LD_PRELOAD: '/usr/lib/torsocks/libtorsocks.so' }), MODES.TORSOCKS);
  });

  it('returns torsocks when DYLD_INSERT_LIBRARIES contains torsocks', () => {
    assert.equal(detectMode({ DYLD_INSERT_LIBRARIES: '/opt/homebrew/lib/torsocks.dylib' }), MODES.TORSOCKS);
  });

  it('returns torsocks when TORSOCKS_CONF_FILE is set', () => {
    assert.equal(detectMode({ TORSOCKS_CONF_FILE: '/etc/tor/torsocks.conf' }), MODES.TORSOCKS);
  });

  it('returns torsocks when TRANSPORT_MODE=torsocks', () => {
    assert.equal(detectMode({ TRANSPORT_MODE: 'torsocks' }), MODES.TORSOCKS);
  });

  it('returns socks5h when TRANSPORT_MODE=socks5h', () => {
    assert.equal(detectMode({ TRANSPORT_MODE: 'socks5h' }), MODES.SOCKS5H);
  });

  it('returns null when no transport indicators are present', () => {
    assert.equal(detectMode({}), null);
  });

  it('prefers SOCKS_URL over LD_PRELOAD', () => {
    assert.equal(
      detectMode({ SOCKS_URL: 'socks5h://127.0.0.1:9050', LD_PRELOAD: '/usr/lib/torsocks/libtorsocks.so' }),
      MODES.SOCKS5H
    );
  });
});

describe('parseSocksEndpoint', () => {
  it('returns the fallback endpoint when SOCKS_URL is unset', () => {
    assert.deepEqual(parseSocksEndpoint(null, '127.0.0.1', 9050), {
      host: '127.0.0.1',
      port: 9050,
    });
  });

  it('parses a custom socks5h URL', () => {
    assert.deepEqual(parseSocksEndpoint('socks5h://tor-proxy.local:9150', '127.0.0.1', 9050), {
      host: 'tor-proxy.local',
      port: 9150,
    });
  });
});

describe('isLoopbackHttpUrl', () => {
  it('accepts localhost and loopback literals', () => {
    assert.equal(isLoopbackHttpUrl('http://localhost:8080'), true);
    assert.equal(isLoopbackHttpUrl('http://127.0.0.1:8080'), true);
    assert.equal(isLoopbackHttpUrl('http://[::1]:8080'), true);
  });

  it('rejects non-http schemes and non-loopback hosts', () => {
    assert.equal(isLoopbackHttpUrl('https://example.com'), false);
    assert.equal(isLoopbackHttpUrl('socks5h://127.0.0.1:9050'), false);
    assert.equal(isLoopbackHttpUrl('http://192.168.1.10:8080'), false);
  });
});
