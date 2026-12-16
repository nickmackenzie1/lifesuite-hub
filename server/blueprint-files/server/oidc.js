'use strict';
/* Sign-in with Pocket ID (or any OpenID Connect provider), the same module as the Hub's and Music's: __NAME__ sends you to id.mackenzie.house, you use your
   passkey, Pocket ID sends you back with a one-time code, and the Hub swaps it for a signed ID token. We check the
   token's signature against Pocket ID's published keys, its issuer, audience, expiry and the nonce we sent, then give
   the browser a __NAME__ session. Code flow with PKCE and a client secret. Node's own crypto only, no dependencies. */
const crypto = require('crypto');
const env = process.env;
const C = {
  OIDC_ISSUER: String(env.OIDC_ISSUER || '').trim().replace(/\/+$/, ''),
  OIDC_CLIENT_ID: String(env.OIDC_CLIENT_ID || '').trim(),
  OIDC_CLIENT_SECRET: String(env.OIDC_CLIENT_SECRET || '').trim(),
  // __NAME__'s address as people type it (https://__HOST__); Pocket ID sends you back to the callback below
  APP_URL: String(env.APP_URL || '').trim().replace(/\/+$/, ''),
  // optional: only these Pocket ID emails may come in (comma-separated); otherwise anyone Pocket ID lets through
  ALLOWED: String(env.OIDC_ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
};

const b64url = buf => Buffer.from(buf).toString('base64url');
const unb64 = s => Buffer.from(String(s), 'base64url');
const rand = (n = 32) => b64url(crypto.randomBytes(n));

const configured = () => !!(C.OIDC_ISSUER && C.OIDC_CLIENT_ID && C.OIDC_CLIENT_SECRET && C.APP_URL);
const redirectUri = () => `${C.APP_URL}/auth/callback`;
const allowed = email => !C.ALLOWED.length || C.ALLOWED.includes(String(email || '').toLowerCase());

/* the provider's addresses and keys, read from its discovery document and remembered */
let meta = null, metaAt = 0, metaTry = 0;
let keys = new Map(), keysAt = 0, keysTry = 0;

async function discover() {
  const now = Date.now();
  if (meta && now - metaAt < 6 * 3600e3) return meta;
  if (meta && now - metaTry < 60e3) return meta;
  metaTry = now;
  const r = await fetch(`${C.OIDC_ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Sign-in provider: HTTP ${r.status}`);
  const j = await r.json();
  if (j.issuer !== C.OIDC_ISSUER) throw new Error(`Sign-in provider calls itself ${j.issuer}, not ${C.OIDC_ISSUER}`);
  if (!j.authorization_endpoint || !j.token_endpoint || !j.jwks_uri) throw new Error('Sign-in provider is missing addresses');
  meta = j; metaAt = now;
  return meta;
}

async function loadKeys(force) {
  const now = Date.now();
  if (!force && keys.size && now - keysAt < 3600e3) return;
  if (now - keysTry < (keys.size ? 60e3 : 5e3)) return; // an unknown key id refetches at most once a minute
  keysTry = now;
  const m = await discover();
  const r = await fetch(m.jwks_uri, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Sign-in keys: HTTP ${r.status}`);
  const j = await r.json();
  const next = new Map();
  for (const k of j.keys || []) {
    if (k.use && k.use !== 'sig') continue;
    try { next.set(k.kid || '', { key: crypto.createPublicKey({ key: k, format: 'jwk' }), alg: k.alg }); } catch { /* skip a bad key */ }
  }
  if (next.size) { keys = next; keysAt = now; }
}

// the signature checks we accept; anything else (including "none") is refused
const ALGS = {
  RS256: (data, key, sig) => crypto.verify('RSA-SHA256', data, key, sig),
  RS384: (data, key, sig) => crypto.verify('RSA-SHA384', data, key, sig),
  RS512: (data, key, sig) => crypto.verify('RSA-SHA512', data, key, sig),
  PS256: (data, key, sig) => crypto.verify('RSA-SHA256', data, { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, sig),
  ES256: (data, key, sig) => crypto.verify('SHA256', data, { key, dsaEncoding: 'ieee-p1363' }, sig),
  ES384: (data, key, sig) => crypto.verify('SHA384', data, { key, dsaEncoding: 'ieee-p1363' }, sig),
  EdDSA: (data, key, sig) => crypto.verify(null, data, key, sig),
};

async function verifyIdToken(token, nonce) {
  if (!token || typeof token !== 'string' || token.length > 16384) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let h, p;
  try { h = JSON.parse(unb64(parts[0])); p = JSON.parse(unb64(parts[1])); } catch { return null; }
  if (!h || !p || !ALGS[h.alg]) return null;
  await loadKeys(false).catch(() => {});
  let k = keys.get(h.kid || '');
  if (!k) { await loadKeys(true).catch(() => {}); k = keys.get(h.kid || ''); }
  if (!k && !h.kid && keys.size === 1) k = [...keys.values()][0];
  if (!k || (k.alg && k.alg !== h.alg)) return null;
  let ok = false;
  try { ok = ALGS[h.alg](Buffer.from(`${parts[0]}.${parts[1]}`), k.key, unb64(parts[2])); } catch { ok = false; }
  if (!ok) return null;
  const now = Date.now() / 1000;
  const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
  if (p.iss !== C.OIDC_ISSUER) return null;
  if (!aud.includes(C.OIDC_CLIENT_ID)) return null;
  if (aud.length > 1 && p.azp !== C.OIDC_CLIENT_ID) return null;
  if (typeof p.exp !== 'number' || p.exp < now - 60) return null;
  if (typeof p.nbf === 'number' && p.nbf > now + 60) return null;
  if (nonce && p.nonce !== nonce) return null;
  if (!p.sub || !p.email) return null;
  return { sub: String(p.sub), email: String(p.email).trim().toLowerCase(), name: String(p.name || p.given_name || '').slice(0, 60) };
}

/* sign-ins in flight: state → { nonce, verifier, next, at }. Ten minutes to finish, at most 500 at once. */
const pending = new Map();
const PENDING_MS = 10 * 60e3;
function sweep() {
  const cut = Date.now() - PENDING_MS;
  for (const [s, v] of pending) if (v.at < cut) pending.delete(s);
  while (pending.size > 500) pending.delete(pending.keys().next().value);
}

// only paths on __NAME__ itself are allowed as the place to land afterwards
const safeNext = n => (typeof n === 'string' && /^\/(?![\/\\])[^\s]*$/.test(n) && n.length < 500 ? n : '/');

async function start(next) {
  const m = await discover();
  sweep();
  const state = rand(), nonce = rand(), verifier = rand(48);
  pending.set(state, { nonce, verifier, next: safeNext(next), at: Date.now() });
  const u = new URL(m.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: 'code',
    client_id: C.OIDC_CLIENT_ID,
    redirect_uri: redirectUri(),
    scope: 'openid email profile',
    state, nonce,
    code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  }).toString();
  return { url: u.toString(), state };
}

class SignInError extends Error {}

async function finish({ code, state, browserState }) {
  const p = state && pending.get(state);
  if (!p || Date.now() - p.at > PENDING_MS) throw new SignInError('That sign-in took too long or was already used.');
  pending.delete(state);
  // the state must also match the cookie set in this browser when the sign-in began (stops someone else's code landing here)
  if (!browserState || browserState.length !== state.length || !crypto.timingSafeEqual(Buffer.from(browserState), Buffer.from(state))) {
    throw new SignInError('That sign-in started in another browser.');
  }
  if (!code) throw new SignInError('The sign-in came back without a code.');
  const m = await discover();
  // the client secret goes in the Authorization header unless the provider says it only takes it in the form
  const methods = m.token_endpoint_auth_methods_supported || ['client_secret_basic'];
  const basic = methods.includes('client_secret_basic') || !methods.includes('client_secret_post');
  const form = { grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: p.verifier };
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (basic) headers.Authorization = 'Basic ' + Buffer.from(`${encodeURIComponent(C.OIDC_CLIENT_ID)}:${encodeURIComponent(C.OIDC_CLIENT_SECRET)}`).toString('base64');
  else Object.assign(form, { client_id: C.OIDC_CLIENT_ID, client_secret: C.OIDC_CLIENT_SECRET });
  const r = await fetch(m.token_endpoint, { method: 'POST', signal: AbortSignal.timeout(10000), headers, body: new URLSearchParams(form) });
  let j = {};
  try { j = await r.json(); } catch { /* not JSON */ }
  if (!r.ok || !j.id_token) throw new SignInError(`Pocket ID didn’t accept the sign-in (${j.error || `HTTP ${r.status}`}).`);
  const id = await verifyIdToken(j.id_token, p.nonce);
  if (!id) throw new SignInError('The sign-in came back, but its signature or details didn’t check out.');
  return { ...id, next: p.next };
}

module.exports = { C, configured, allowed, redirectUri, start, finish, verifyIdToken, safeNext, SignInError, _reset: () => { meta = null; keys = new Map(); metaTry = keysTry = 0; pending.clear(); } };
