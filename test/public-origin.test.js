import test from 'node:test';
import assert from 'node:assert/strict';
import { getPublicOrigin, isLoopbackOrigin } from '../src/lib/public-origin.js';

const request = (url, headers = {}) => ({
  url,
  headers: new Headers(headers),
});

test('production behind a proxy uses the forwarded custom domain, not localhost', () => {
  const origin = getPublicOrigin(
    request('http://localhost:3000/api/receipts/RCP-1', { host: 'localhost:3000', 'x-forwarded-host': 'os.cevacdo.org', 'x-forwarded-proto': 'https' }),
    { NODE_ENV: 'production' }
  );
  assert.equal(origin, 'https://os.cevacdo.org');
});

test('a localhost value copied into production env is ignored', () => {
  const origin = getPublicOrigin(
    request('http://localhost:3000/x', { host: 'os.cevacdo.org' }),
    { NODE_ENV: 'production', API_URL: 'http://localhost:3000' }
  );
  assert.equal(origin, 'https://os.cevacdo.org');
});

test('XHAIRA_PUBLIC_URL wins when it is a real domain', () => {
  const origin = getPublicOrigin(
    request('http://localhost:3000/x', { 'x-forwarded-host': 'other.example.org' }),
    { NODE_ENV: 'production', XHAIRA_PUBLIC_URL: 'https://os.cevacdo.org/', API_URL: 'http://localhost:3000' }
  );
  assert.equal(origin, 'https://os.cevacdo.org');
});

test('development keeps localhost', () => {
  const origin = getPublicOrigin(request('http://localhost:3000/x', { host: 'localhost:3000' }), { NODE_ENV: 'development' });
  assert.equal(origin, 'http://localhost:3000');
});

test('malformed host headers are not trusted', () => {
  const origin = getPublicOrigin(
    request('https://os.cevacdo.org/x', { 'x-forwarded-host': 'evil.example/<script>' }),
    { NODE_ENV: 'production' }
  );
  assert.equal(origin, 'https://os.cevacdo.org');
});

test('loopback detection', () => {
  assert.equal(isLoopbackOrigin('http://localhost:3000'), true);
  assert.equal(isLoopbackOrigin('http://127.0.0.1'), true);
  assert.equal(isLoopbackOrigin('https://os.cevacdo.org'), false);
});
