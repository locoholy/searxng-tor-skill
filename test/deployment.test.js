import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..');

function read(relativePath) {
  return readFileSync(join(root, relativePath), 'utf8');
}

describe('bundled deployment topology', () => {
  it('routes self-hosted SearXNG outbound traffic through the bundled Tor proxy service', () => {
    const settings = read('searxng-config/settings.yml');
    assert.match(settings, /using_tor_proxy:\s*true/);
    assert.match(settings, /all:\/\/:\s*\n\s*-\s*socks5h:\/\/tor:9050/);
  });

  it('publishes the bundled Tor SOCKS port on loopback for host-side tools', () => {
    const compose = read('docker-compose.yml');
    assert.match(compose, /image:\s+osminogin\/tor-simple:latest/);
    assert.match(compose, /127\.0\.0\.1:9050:9050/);
    assert.match(compose, /depends_on:\s*\n\s*-\s*tor/);
  });

  it('forces torsocks mode inside the wrapper scripts', () => {
    const torSearch = read('bin/tor-search');
    const torContent = read('bin/tor-content');
    assert.match(torSearch, /TRANSPORT_MODE=torsocks/);
    assert.match(torContent, /TRANSPORT_MODE=torsocks/);
  });
});
