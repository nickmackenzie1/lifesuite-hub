// The Hub end to end: a fake Cloudflare signs tokens, the real Hub checks them. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TEAM = 'https://test-house.cloudflareaccess.com';
const AUD = 'hub-aud-123';

// fake Cloudflare: one real key and one stranger's key
const real = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...real.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const certs = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ keys: [jwk] })); });
await new Promise(r => certs.listen(0, '127.0.0.1', r));

// fake GitHub: releases for one repo, a 404 for anything else; remembers the token it was sent
let ghAuth = null;
const gh = http.createServer((req, res) => {
  ghAuth = req.headers.authorization || null;
  if (req.url.startsWith('/repos/nickmackenzie1/cadence/releases')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify([
      { tag_name: 'v0.50.0', name: 'Cadence 0.50.0', body: 'Desk joins the House.\n<script>alert(1)</script>', html_url: 'https://github.com/nickmackenzie1/cadence/releases/tag/v0.50.0', published_at: '2026-12-02T05:00:00Z' },
      { tag_name: 'v0.49.2', name: 'Cadence 0.49.2', body: 'Shatter the holo pane.', html_url: 'https://github.com/x', published_at: '2026-12-01T05:00:00Z' },
      { tag_name: 'v0.51.0', draft: true, body: 'not out yet' },
    ]));
  }
  res.writeHead(404); res.end('{}');
});
await new Promise(r => gh.listen(0, '127.0.0.1', r));
delete process.env.GITHUB_TOKEN;
process.env.GITHUB_API = `http://127.0.0.1:${gh.address().port}`;

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-test-'));
process.env.CF_ACCESS_TEAM_DOMAIN = TEAM;
process.env.CF_ACCESS_AUD = AUD;
process.env.CF_ACCESS_CERTS_URL = `http://127.0.0.1:${certs.address().port}/certs`;
process.env.ADMIN_EMAIL = 'Dad@Example.com';

const db = require('../server/db.js');
const { handle } = require('../server/app.js');
db.ensureAdmin(process.env.ADMIN_EMAIL);
const hub = http.createServer(handle);
await new Promise(r => hub.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${hub.address().port}`;
const host = new URL(base).host;

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(claims = {}, { key = real.privateKey, kid = 'k1' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const body = b64({ aud: [AUD], iss: TEAM, exp: now + 600, iat: now, email: 'dad@example.com', ...claims });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const as = (email, claims) => ({ 'cf-access-jwt-assertion': sign({ email, ...claims }) });
const get = (p, headers = {}) => fetch(base + p, { headers, redirect: 'manual' });
const post = (p, form, headers = {}) => fetch(base + p, {
  method: 'POST', redirect: 'manual', body: new URLSearchParams(form),
  headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded', ...headers },
});

test.after(() => { hub.close(); certs.close(); gh.close(); });

test('no token, or a bad one, is turned away', async () => {
  assert.equal((await get('/')).status, 403);
  assert.equal((await get('/', { 'cf-access-jwt-assertion': 'nonsense' })).status, 403);
  assert.equal((await get('/', { 'cf-access-jwt-assertion': sign({}, { key: stranger.privateKey }) })).status, 403, 'signed by the wrong key');
  assert.equal((await get('/', as('dad@example.com', { aud: ['someone-else'] }))).status, 403, 'wrong audience');
  assert.equal((await get('/', as('dad@example.com', { iss: 'https://evil.cloudflareaccess.com' }))).status, 403, 'wrong issuer');
  assert.equal((await get('/', as('dad@example.com', { exp: Math.floor(Date.now() / 1000) - 3600 }))).status, 403, 'expired');
  assert.equal((await get('/', as(undefined, { email: undefined }))).status, 403, 'no person behind it');
});

test('the first admin from .env gets in, by header or by cookie', async () => {
  const r = await get('/', as('dad@example.com'));
  assert.equal(r.status, 200);
  assert.match(await r.text(), /THE HOUSE|The House/);
  const c = await get('/', { cookie: `CF_Authorization=${sign()}` });
  assert.equal(c.status, 200);
  assert.equal((await get('/admin', as('dad@example.com'))).status, 200);
});

test('someone Cloudflare let in but who is not family sees a polite no', async () => {
  const r = await get('/', as('stranger@example.com'));
  assert.equal(r.status, 403);
  assert.match(await r.text(), /isn’t in the family list/);
});

test('admin adds family, a room, and keys; the room can then ask the Hub', async () => {
  const admin = as('dad@example.com');
  let r = await post('/admin/members/add', { email: 'Mom@Example.com', name: 'Mom', role: 'member' }, admin);
  assert.equal(r.status, 303);

  r = await post('/admin/apps/add', { id: 'stereo', name: 'Stereo', url: 'https://stereo.mackenzie.house/', room: '3', kind: 'built', about: 'Radio and records.' }, admin);
  assert.equal(r.status, 200);
  const key = (await r.text()).match(/data-key="([^"]+)"/)[1];
  assert.ok(key.length > 30);

  // mom sees no rooms until she has a key
  let me = await (await get('/api/me', as('mom@example.com'))).json();
  assert.deepEqual(me.rooms, []);
  assert.equal((await get('/admin', as('mom@example.com'))).status, 403, 'family members are not admins');

  const room = { authorization: `Bearer ${key}` };
  let m = await (await get('/api/app/member?email=mom@example.com', room)).json();
  assert.equal(m.allowed, false);
  assert.equal(m.member.name, 'Mom');

  r = await post('/admin/access', [['email', 'mom@example.com'], ['app', 'stereo']], admin);
  assert.equal(r.status, 303);
  me = await (await get('/api/me', as('mom@example.com'))).json();
  assert.deepEqual(me.rooms.map(x => x.id), ['stereo']);
  m = await (await get('/api/app/member?email=MOM@example.com', room)).json();
  assert.equal(m.allowed, true);
  assert.equal((await (await get('/api/app/member?email=nobody@example.com', room)).json()).allowed, false);

  r = await fetch(`${base}/api/app/hello`, { method: 'POST', headers: { ...room, 'content-type': 'application/json' }, body: JSON.stringify({ version: '0.2.5' }) });
  assert.equal((await r.json()).room, 'stereo');
  assert.equal(db.app('stereo').version, '0.2.5');

  const dir = await (await get('/api/app/directory?email=mom@example.com', room)).json();
  assert.deepEqual(dir.rooms.map(x => x.name), ['Stereo']);

  // a new key replaces the old one
  r = await post('/admin/apps/key', { id: 'stereo' }, admin);
  const key2 = (await r.text()).match(/data-key="([^"]+)"/)[1];
  assert.equal((await get('/api/app/member?email=mom@example.com', room)).status, 401);
  assert.equal((await get('/api/app/member?email=mom@example.com', { authorization: `Bearer ${key2}` })).status, 200);
});

test('a room key is required, and only a real one works', async () => {
  assert.equal((await get('/api/app/member?email=dad@example.com')).status, 401);
  assert.equal((await get('/api/app/member?email=dad@example.com', { authorization: 'Bearer made-up' })).status, 401);
});

test('forms only work from the Hub’s own pages', async () => {
  const r = await post('/admin/members/add', { email: 'sneaky@example.com' }, { ...as('dad@example.com'), origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  assert.equal(db.member('sneaky@example.com'), null);
});

test('the House always keeps an admin, and nobody removes themselves', async () => {
  const admin = as('dad@example.com');
  let r = await post('/admin/members/role', { email: 'dad@example.com', role: 'member' }, admin);
  assert.equal(r.status, 400);
  assert.match(await r.text(), /at least one admin/);
  r = await post('/admin/members/remove', { email: 'dad@example.com' }, admin);
  assert.equal(r.status, 400);
  assert.equal(db.member('dad@example.com').role, 'admin');
});

test('bad input gets a plain explanation, not a crash', async () => {
  const admin = as('dad@example.com');
  let r = await post('/admin/apps/add', { id: 'Bad Name!', name: 'X', url: 'https://x.mackenzie.house' }, admin);
  assert.equal(r.status, 400);
  assert.match(await r.text(), /lower-case letters/);
  r = await post('/admin/apps/add', { id: 'x', name: 'X', url: 'javascript:alert(1)' }, admin);
  assert.equal(r.status, 400);
  r = await post('/admin/members/add', { email: 'not-an-email' }, admin);
  assert.equal(r.status, 400);
});

test('plugged-in rooms are listed but get no key', async () => {
  const r = await post('/admin/apps/add', { id: 'photos', name: 'Photos', url: 'https://photos.mackenzie.house', kind: 'plugged' }, as('dad@example.com'));
  assert.equal(r.status, 303);
  assert.equal(db.app('photos').kind, 'plugged');
  const page = await (await get('/', as('dad@example.com'))).text();
  assert.match(page, /PLUGGED IN/);
});

test('pages escape what people type', async () => {
  await post('/admin/members/add', { email: 'kid@example.com', name: '<script>alert(1)</script>' }, as('dad@example.com'));
  const page = await (await get('/admin', as('dad@example.com'))).text();
  assert.ok(!page.includes('<script>alert(1)</script>'));
  assert.ok(page.includes('&lt;script&gt;'));
});

test('health check and stylesheet need no sign-in', async () => {
  assert.equal(await (await get('/healthz')).text(), 'ok');
  assert.equal((await get('/hub.css')).status, 200);
  assert.equal(host.length > 0, true);
});

async function newRoom(id, name) {
  const r = await post('/admin/apps/add', { id, name, url: `https://${id}.mackenzie.house`, kind: 'built' }, as('dad@example.com'));
  return { authorization: `Bearer ${(await r.text()).match(/data-key="([^"]+)"/)[1]}` };
}

test('updates: the Hub reads a room’s releases and tells its deploy script which version to run', async () => {
  const admin = as('dad@example.com');
  const desk = await newRoom('desk', 'Desk');
  await fetch(`${base}/api/app/hello`, { method: 'POST', headers: { ...desk, 'content-type': 'application/json' }, body: '{"version":"0.49.2"}' });
  assert.deepEqual(await (await get('/api/app/update', desk)).json(), { follow: 'stable' }, 'keeps up to date by default');

  let r = await post('/admin/updates/repo', { id: 'desk', repo: 'https://github.com/nickmackenzie1/cadence.git' }, admin);
  assert.equal(r.status, 303);
  assert.equal(db.app('desk').repo, 'nickmackenzie1/cadence');
  assert.deepEqual(db.releases('desk').map(x => x.tag), ['v0.50.0', 'v0.49.2'], 'drafts are left out');

  const page = await (await get('/admin/updates', admin)).text();
  assert.match(page, /Desk joins the House/);
  assert.match(page, /RUNNING 0\.49\.2/);
  assert.match(page, /v0\.50\.0, is ready/);
  assert.ok(!page.includes('<script>alert(1)</script>'), 'release notes are escaped');

  r = await post('/admin/updates/plan', { id: 'desk', mode: 'hold', pinned: '' }, admin);
  assert.equal(r.status, 303);
  assert.deepEqual(await (await get('/api/app/update', desk)).json(), { follow: 'tag', tag: 'v0.49.2' }, 'holds where it is');
  await post('/admin/updates/plan', { id: 'desk', mode: 'hold', pinned: 'v0.50.0' }, admin);
  assert.deepEqual(await (await get('/api/app/update', desk)).json(), { follow: 'tag', tag: 'v0.50.0' });
  r = await post('/admin/updates/plan', { id: 'desk', mode: 'hold', pinned: 'v9.9.9' }, admin);
  assert.equal(r.status, 400, 'only real releases');
  await post('/admin/updates/plan', { id: 'desk', mode: 'auto' }, admin);
  assert.deepEqual(await (await get('/api/app/update', desk)).json(), { follow: 'stable' });

  r = await post('/admin/updates/repo', { id: 'desk', repo: 'nickmackenzie1/nope' }, admin);
  assert.match(db.app('desk').check_error, /doesn’t know that repo/);
  assert.equal(db.releases('desk').length, 2, 'a failed check keeps what it had');
  assert.equal((await post('/admin/updates/repo', { id: 'desk', repo: 'not a repo' }, admin)).status, 400);
  assert.equal((await get('/admin/updates', as('mom@example.com'))).status, 403, 'admins only');
});

test('shared keys: pasted once, handed only to the rooms ticked, never shown to a browser', async () => {
  const admin = as('dad@example.com');
  const library = await newRoom('library', 'Library');
  const kitchen = await newRoom('kitchen', 'Kitchen');
  let r = await post('/admin/keys/save', [['name', 'discogs_token'], ['value', 'sekrit-value-123'], ['note', 'From discogs.com'], ['app', 'library']], admin);
  assert.equal(r.status, 303);
  assert.deepEqual(await (await get('/api/app/keys', library)).json(), { keys: { DISCOGS_TOKEN: 'sekrit-value-123' } });
  assert.deepEqual(await (await get('/api/app/keys', kitchen)).json(), { keys: {} });
  assert.equal((await get('/api/app/keys')).status, 401);

  for (const p of ['/admin/keys', '/admin', '/admin/updates', '/', '/api/me']) {
    assert.ok(!(await (await get(p, admin)).text()).includes('sekrit-value-123'), `${p} never shows a value`);
  }
  assert.match(await (await get('/admin/keys', admin)).text(), /DISCOGS_TOKEN/);

  // an empty value changes only who can read it
  await post('/admin/keys/save', [['name', 'DISCOGS_TOKEN'], ['value', ''], ['app', 'library'], ['app', 'kitchen']], admin);
  assert.deepEqual(await (await get('/api/app/keys', kitchen)).json(), { keys: { DISCOGS_TOKEN: 'sekrit-value-123' } });
  assert.equal((await post('/admin/keys/save', { name: 'NEW_ONE', value: '' }, admin)).status, 400);
  assert.equal((await post('/admin/keys/save', { name: '1 bad', value: 'x' }, admin)).status, 400);

  // the Hub's own GitHub token can be a shared key
  await post('/admin/keys/save', { name: 'GITHUB_TOKEN', value: 'gh-token-xyz' }, admin);
  await post('/admin/updates/check', {}, admin);
  assert.equal(ghAuth, 'Bearer gh-token-xyz');

  await post('/admin/keys/remove', { name: 'DISCOGS_TOKEN' }, admin);
  assert.deepEqual(await (await get('/api/app/keys', library)).json(), { keys: {} });
});
