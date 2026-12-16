'use strict';
/* Who is this? With Pocket ID set up (OIDC_* in .env), the answer is the Hub's own session cookie, given out by
   /auth/callback after a passkey sign-in (server/oidc.js). The older Cloudflare Access check below still works if
   only CF_ACCESS_* is set, but the House no longer uses Cloudflare (2026-12-04).
   Cloudflare Access signs every request it lets through with a JWT (RS256). We check the signature
   against the team's public keys, the audience, the issuer and the expiry. A bare header is never trusted. */
const crypto = require('crypto');
const C = require('./config');
const oidc = require('./oidc');
const db = require('./db');

let keys = new Map();
let fetchedAt = 0;
let lastTry = 0;

const b64 = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const certsUrl = () => C.CERTS_URL || `${C.TEAM}/cdn-cgi/access/certs`;

async function loadKeys(force) {
  const now = Date.now();
  if (!force && keys.size && now - fetchedAt < 3600e3) return;
  if (now - lastTry < (keys.size ? 60e3 : 5e3)) return; // an unknown key id refetches at most once a minute
  lastTry = now;
  const r = await fetch(certsUrl(), { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Cloudflare keys: HTTP ${r.status}`);
  const j = await r.json();
  const next = new Map();
  for (const k of j.keys || []) {
    try { if (k.kid) next.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })); } catch { /* skip a bad key */ }
  }
  if (next.size) { keys = next; fetchedAt = now; }
}

async function verify(token) {
  if (!token || typeof token !== 'string' || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let h, p;
  try { h = JSON.parse(b64(parts[0])); p = JSON.parse(b64(parts[1])); } catch { return null; }
  if (!h || h.alg !== 'RS256' || !h.kid || !p) return null;
  await loadKeys(false).catch(() => {});
  let key = keys.get(h.kid);
  if (!key) { await loadKeys(true).catch(() => {}); key = keys.get(h.kid); }
  if (!key) return null;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64(parts[2]));
  if (!ok) return null;
  const now = Date.now() / 1000;
  const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
  if (!C.AUDS.length || !aud.some(a => C.AUDS.includes(a))) return null;
  if (p.iss !== C.TEAM) return null;
  if (typeof p.exp !== 'number' || p.exp < now - 30) return null;
  if (typeof p.nbf === 'number' && p.nbf > now + 30) return null;
  if (!p.email) return null; // service tokens have no person behind them
  return { email: String(p.email).trim().toLowerCase() };
}

function cookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

const cloudflare = () => !!(C.TEAM && C.AUDS.length);
const configured = () => oidc.configured() || cloudflare();
const devMode = () => !configured() && !!C.DEV_EMAIL && !C.PROD;

// the Hub's own sign-in cookie; __Host- keeps it to this exact address over https
const secure = () => C.HUB_URL.startsWith('https://');
const SESSION = () => (secure() ? '__Host-hub_session' : 'hub_session');
const STATE = () => (secure() ? '__Host-hub_signin' : 'hub_signin');
function setCookie(name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure() ? '; Secure' : ''}`;
}

async function who(req) {
  if (devMode()) return { email: C.DEV_EMAIL, dev: true };
  if (oidc.configured()) {
    const email = db.session(cookie(req, SESSION()));
    return email ? { email } : null;
  }
  if (!cloudflare()) return null;
  return verify(req.headers['cf-access-jwt-assertion'] || cookie(req, 'CF_Authorization'));
}

module.exports = { who, verify, configured, devMode, cookie, setCookie, SESSION, STATE };
