// Sign-in with Pocket ID end to end: a fake Pocket ID (discovery, keys, token endpoint) signs ID tokens with ES256,
// the real Hub runs the code flow and checks them. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CLIENT = 'hub-client', SECRET = 'hub-secret';

// fake Pocket ID
const real = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const stranger = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = { ...real.publicKey.export({ format: 'jwk' }), kid: 'pk1', alg: 'ES256', use: 'sig' };
let ISSUER = '';
const codes = new Map(); // code → { claims, challenge, redirect }
let nextClaims = {}, nextSigner = {}, tokenCalls = 0;
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(claims, { key = real.privateKey, kid = 'pk1', alg = 'ES256' } = {}) {
  const head = b64({ alg, kid, typ: 'JWT' });
  const body = b64(claims);
  const sig = alg === 'none' ? '' : crypto.sign('SHA256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const idp = http.createServer(async (req, res) => {
  const u = new URL(req.url, ISSUER);
  const out = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (u.pathname === '/.well-known/openid-configuration') {
    return out(200, { issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/api/oidc/token`, jwks_uri: `${ISSUER}/.well-known/jwks.json` });
  }
  if (u.pathname === '/.well-known/jwks.json') return out(200, { keys: [jwk] });
  if (u.pathname === '/api/oidc/token' && req.method === 'POST') {
    tokenCalls++;
    let body = ''; for await (const c of req) body += c;
    const f = new URLSearchParams(body);
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `${CLIENT}:${SECRET}`) return out(401, { error: 'invalid_client' });
    const c = codes.get(f.get('code'));
    codes.delete(f.get('code'));
    if (!c) return out(400, { error: 'invalid_grant' });
    const challenge = crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url');
    if (challenge !== c.challenge || f.get('redirect_uri') !== c.redirect) return out(400, { error: 'invalid_grant' });
    return out(200, { access_token: 'x', token_type: 'Bearer', id_token: sign(c.claims, c.signer) });
  }
  res.writeHead(404); res.end();
});
await new Promise(r => idp.listen(0, '127.0.0.1', r));
ISSUER = `http://127.0.0.1:${idp.address().port}`;

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-oidc-'));
for (const k of ['CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'HUB_DEV_EMAIL', 'GITHUB_TOKEN']) delete process.env[k];
process.env.OIDC_ISSUER = ISSUER;
process.env.OIDC_CLIENT_ID = CLIENT;
process.env.OIDC_CLIENT_SECRET = SECRET;
process.env.ADMIN_EMAIL = 'dad@example.com';

const db = require('../server/db.js');
const { handle } = require('../server/app.js');
db.ensureAdmin(process.env.ADMIN_EMAIL);
const hub = http.createServer(handle);
await new Promise(r => hub.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${hub.address().port}`;
process.env.HUB_URL = base; // read lazily below through config? no: config is read once, so set it on the object
require('../server/config.js').HUB_URL = base;

test.after(() => { hub.close(); idp.close(); });

const cookiesOf = r => (r.headers.getSetCookie?.() || []).map(c => c.split(';')[0]);
const jar = list => list.filter(c => !c.endsWith('=')).join('; ');

// what a browser does: open a page, get sent to Pocket ID, Pocket ID sends back a code, follow it
async function signIn(claims = {}, { signer = {}, tamper } = {}) {
  const start = await fetch(base + '/admin', { redirect: 'manual' });
  assert.equal(start.status, 303);
  assert.equal(start.headers.get('location'), '/auth/login?next=%2Fadmin');
  const login = await fetch(base + start.headers.get('location'), { redirect: 'manual' });
  assert.equal(login.status, 303);
  const to = new URL(login.headers.get('location'));
  assert.equal(to.origin + to.pathname, `${ISSUER}/authorize`);
  const q = to.searchParams;
  assert.equal(q.get('client_id'), CLIENT);
  assert.equal(q.get('redirect_uri'), `${base}/auth/callback`);
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.match(q.get('scope'), /openid/);
  const browser = cookiesOf(login);
  const now = Math.floor(Date.now() / 1000);
  const code = crypto.randomBytes(8).toString('hex');
  codes.set(code, {
    claims: { iss: ISSUER, aud: CLIENT, sub: 'u-dad', email: 'Dad@Example.com', name: 'Dad', nonce: q.get('nonce'), iat: now, exp: now + 300, ...claims },
    signer, challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'),
  });
  let back = `${base}/auth/callback?code=${code}&state=${q.get('state')}`;
  let cookie = jar(browser);
  if (tamper) ({ back, cookie } = tamper({ back, cookie, state: q.get('state') }));
  const cb = await fetch(back, { redirect: 'manual', headers: { cookie } });
  return { cb, session: jar(cookiesOf(cb)) };
}

test('nothing opens without signing in; pages send you to Pocket ID, the API says 401', async () => {
  assert.equal((await fetch(base + '/', { redirect: 'manual' })).status, 303);
  assert.equal((await fetch(base + '/api/me')).status, 401);
  assert.equal((await fetch(base + '/', { headers: { cookie: 'hub_session=made-up' }, redirect: 'manual' })).status, 303);
});

test('a passkey sign-in lands you back where you were, signed in', async () => {
  const { cb, session } = await signIn();
  assert.equal(cb.status, 303);
  assert.equal(cb.headers.get('location'), '/admin');
  const set = cb.headers.getSetCookie().join('\n');
  assert.match(set, /hub_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000/);
  const me = await (await fetch(base + '/api/me', { headers: { cookie: session } })).json();
  assert.equal(me.email, 'dad@example.com');
  assert.equal(me.role, 'admin');
  const page = await (await fetch(base + '/admin', { headers: { cookie: session } })).text();
  assert.match(page, /Sign out/);
});

test('sign out ends the session for good', async () => {
  const { session } = await signIn();
  const out = await fetch(base + '/auth/logout', { method: 'POST', headers: { cookie: session, origin: base } });
  assert.equal(out.status, 200);
  assert.match(out.headers.getSetCookie().join(''), /hub_session=; .*Max-Age=0/);
  assert.equal((await fetch(base + '/api/me', { headers: { cookie: session } })).status, 401);
  // and a sign-out from another site is refused
  const { session: s2 } = await signIn();
  assert.equal((await fetch(base + '/auth/logout', { method: 'POST', headers: { cookie: s2, origin: 'https://evil.example' } })).status, 403);
  assert.equal((await fetch(base + '/api/me', { headers: { cookie: s2 } })).status, 200);
});

test('tokens that don’t check out are refused', async () => {
  const bad = async (claims, opts) => { const { cb } = await signIn(claims, opts); assert.equal(cb.status, 400, JSON.stringify(claims)); assert.equal(cb.headers.getSetCookie().some(c => /hub_session=[^;]/.test(c)), false); };
  await bad({}, { signer: { key: stranger.privateKey } });
  await bad({}, { signer: { alg: 'none' } });
  await bad({ aud: 'another-app' });
  await bad({ iss: 'https://evil.example' });
  await bad({ exp: Math.floor(Date.now() / 1000) - 3600 });
  await bad({ nonce: 'not-the-one-we-sent' });
  await bad({ email: undefined });
});

test('a code can’t be carried into another browser, reused, or sent back with a made-up state', async () => {
  // no sign-in cookie: the code was started elsewhere
  let r = await signIn({}, { tamper: ({ back }) => ({ back, cookie: '' }) });
  assert.equal(r.cb.status, 400);
  // made-up state
  r = await signIn({}, { tamper: ({ back, cookie }) => ({ back: back.replace(/state=[^&]+/, 'state=madeup'), cookie }) });
  assert.equal(r.cb.status, 400);
  // replay the same callback twice: the second is refused
  let first;
  r = await signIn({}, { tamper: x => (first = x) });
  assert.equal(r.cb.status, 303);
  const again = await fetch(first.back, { redirect: 'manual', headers: { cookie: first.cookie } });
  assert.equal(again.status, 400);
});

test('only safe places to land: an outside address after sign-in goes home instead', async () => {
  const login = await fetch(base + '/auth/login?next=' + encodeURIComponent('//evil.example/x'), { redirect: 'manual' });
  const q = new URL(login.headers.get('location')).searchParams;
  const now = Math.floor(Date.now() / 1000);
  const code = 'c-next';
  codes.set(code, { claims: { iss: ISSUER, aud: CLIENT, sub: 'u-dad', email: 'dad@example.com', nonce: q.get('nonce'), exp: now + 300 }, signer: {}, challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
  const cb = await fetch(`${base}/auth/callback?code=${code}&state=${q.get('state')}`, { redirect: 'manual', headers: { cookie: jar(cookiesOf(login)) } });
  assert.equal(cb.headers.get('location'), '/');
});

test('someone with a Pocket ID account who isn’t family gets a polite no and no session', async () => {
  const { cb } = await signIn({ sub: 'u-guest', email: 'guest@example.com' });
  assert.equal(cb.status, 403);
  assert.match(await cb.text(), /Not on the list yet/);
});

test('an email is tied to the first Pocket ID account that used it; an admin can reset that', async () => {
  const sign = (await signIn()).session; // dad, sub u-dad
  await fetch(base + '/admin/members/add', { method: 'POST', redirect: 'manual', headers: { cookie: sign, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email: 'mum@example.com', name: 'Mum', role: 'member' }) });
  assert.equal((await signIn({ sub: 'u-mum', email: 'mum@example.com' })).cb.status, 303);
  // someone changes their Pocket ID email to Mum's: a different account, refused
  const hijack = await signIn({ sub: 'u-other', email: 'mum@example.com' });
  assert.equal(hijack.cb.status, 403);
  assert.match(await hijack.cb.text(), /different Pocket ID account/);
  // Mum got a new Pocket ID account; the admin resets her sign-in, which also signs her out everywhere
  const mumOld = (await signIn({ sub: 'u-mum', email: 'mum@example.com' })).session;
  const reset = await fetch(base + '/admin/members/reset', { method: 'POST', redirect: 'manual', headers: { cookie: sign, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email: 'mum@example.com' }) });
  assert.equal(reset.status, 303);
  assert.equal((await fetch(base + '/api/me', { headers: { cookie: mumOld } })).status, 401);
  assert.equal((await signIn({ sub: 'u-mum-new', email: 'mum@example.com' })).cb.status, 303);
});

test('cancelling at Pocket ID, or Pocket ID being down, explains itself calmly', async () => {
  const c = await fetch(base + '/auth/callback?error=access_denied&state=x', { redirect: 'manual' });
  assert.equal(c.status, 400);
  assert.match(await c.text(), /didn’t finish/);
  const oidc = require('../server/oidc.js');
  const cfg = require('../server/config.js');
  const was = cfg.OIDC_ISSUER;
  cfg.OIDC_ISSUER = 'http://127.0.0.1:1';
  oidc._reset();
  const down = await fetch(base + '/auth/login', { redirect: 'manual' });
  assert.equal(down.status, 503);
  assert.match(await down.text(), /can’t be reached/);
  cfg.OIDC_ISSUER = was;
  oidc._reset();
});
