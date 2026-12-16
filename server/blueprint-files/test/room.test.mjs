// __NAME__ starts, answers its health check, and keeps everything behind the sign-in. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), '__ID__-test-'));
process.env.OIDC_ISSUER = 'http://127.0.0.1:1';
process.env.OIDC_CLIENT_ID = 'x';
process.env.OIDC_CLIENT_SECRET = 'y';
process.env.APP_URL = 'http://localhost';
for (const k of ['HUB_URL', 'HUB_KEY', 'DEV_EMAIL']) delete process.env[k];
const { handle } = require('../server.js');
const server = http.createServer(handle);
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

test('health check answers without signing in', async () => {
  const r = await fetch(`${base}/healthz`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ok');
});

test('pages send you to sign in; the API says 401; the look is public', async () => {
  const r = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/auth/login?next=%2F');
  assert.equal((await fetch(`${base}/api/me`)).status, 401);
  assert.equal((await fetch(`${base}/room.css`)).status, 200);
});

test('Pocket ID being away is explained, not a crash', async () => {
  const r = await fetch(`${base}/auth/login`, { redirect: 'manual' });
  assert.equal(r.status, 503);
  assert.match(await r.text(), /can’t be reached/);
});

test('cross-site posts are refused', async () => {
  assert.equal((await fetch(`${base}/auth/logout`, { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
});
