'use strict';
/* __NAME__: a room in the House. Made from the Hub's Blueprint; plain Node 22, no npm dependencies.
   Sign-in with Pocket ID (server/oidc.js), the Hub for who may come in (server/hub.js), Switchboard for AI
   (server/ai.js) and ntfy for a quiet nudge (server/notify.js). Everything works with any of them missing. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const oidc = require('./server/oidc');
const hub = require('./server/hub');
const sessions = require('./server/sessions');

const PORT = +process.env.PORT || __PORT__;
const PUBLIC = path.join(__dirname, 'public');
const PROD = process.env.NODE_ENV === 'production';
const DEV_EMAIL = String(process.env.DEV_EMAIL || '').trim().toLowerCase();
const devMode = () => !oidc.configured() && !!DEV_EMAIL && !PROD;
const secure = () => oidc.C.APP_URL.startsWith('https://');
const SESSION = () => (secure() ? '__Host-__ID___session' : '__ID___session');
const STATE = () => (secure() ? '__Host-__ID___signin' : '__ID___signin');

const SECURITY = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
};
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function send(res, code, body, type = 'text/html; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY, ...extra });
  res.end(body);
}
const json = (res, code, o) => send(res, code, JSON.stringify(o), 'application/json; charset=utf-8');
const go = (res, to, cookies) => { res.writeHead(303, { Location: to, 'Cache-Control': 'no-store', ...SECURITY, ...(cookies ? { 'Set-Cookie': cookies } : {}) }); res.end(); };
const setCookie = (name, value, age) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure() ? '; Secure' : ''}`;
function cookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}
function sameOrigin(req) {
  const o = req.headers.origin;
  if (o) { try { return new URL(o).host === req.headers.host; } catch { return false; } }
  return req.headers['sec-fetch-site'] !== 'cross-site';
}
const page = (title, line) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · __NAME__</title><link rel="stylesheet" href="/room.css"></head><body><div class="page"><header class="bar"><span>MACKENZIE.HOUSE</span><span class="mid">__UPPER__</span><span class="end"></span></header><main><section class="hero"><h1>${esc(title)}</h1><p>${line}</p></section></main></div></body></html>`;

// who is this? { email, name } or null
async function who(req) {
  if (devMode()) return { email: DEV_EMAIL, name: '' };
  if (!oidc.configured()) return null;
  return sessions.get(cookie(req, SESSION()));
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://room');
  const p = url.pathname;
  try {
    if (p === '/healthz') return send(res, 200, 'ok', 'text/plain; charset=utf-8');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) return json(res, 403, { error: 'Cross-site request refused.' });

    // signing in and out with Pocket ID
    if (p === '/auth/login' && req.method === 'GET') {
      if (!oidc.configured()) return send(res, 403, page('Not set up', 'Sign-in isn’t set up yet: add the OIDC lines to <code>.env</code>.'));
      try { const s = await oidc.start(url.searchParams.get('next')); return go(res, s.url, [setCookie(STATE(), s.state, 600)]); }
      catch (e) { console.warn('Pocket ID', e.message); return send(res, 503, page('Not signed in', 'Pocket ID can’t be reached right now. <a href="/auth/login">Try again</a>.')); }
    }
    if (p === '/auth/callback' && req.method === 'GET') {
      const clear = setCookie(STATE(), '', 0);
      if (url.searchParams.get('error')) return send(res, 400, page('Not signed in', 'The sign-in didn’t finish. Nothing changed. <a href="/auth/login">Try again</a>.'), undefined, { 'Set-Cookie': clear });
      let id;
      try { id = await oidc.finish({ code: url.searchParams.get('code'), state: url.searchParams.get('state'), browserState: cookie(req, STATE()) }); }
      catch (e) { console.warn('sign-in', e.message); return send(res, 400, page('Not signed in', 'That sign-in didn’t check out. <a href="/auth/login">Try again</a>.'), undefined, { 'Set-Cookie': clear }); }
      if (!oidc.allowed(id.email) || !(await hub.allowed(id.email))) return send(res, 403, page('No key yet', `You’re signed in as ${esc(id.email)}, but you don’t have a key to __NAME__. Ask whoever runs the House.`), undefined, { 'Set-Cookie': clear });
      const tok = sessions.create(id);
      return go(res, id.next, [clear, setCookie(SESSION(), tok, sessions.DAYS * 86400)]);
    }
    if (p === '/auth/logout' && req.method === 'POST') {
      sessions.end(cookie(req, SESSION()));
      return send(res, 200, page('Signed out', 'You’re signed out of __NAME__. <a href="/auth/login">Sign in again</a>.'), undefined, { 'Set-Cookie': setCookie(SESSION(), '', 0) });
    }
    if (p === '/room.css' || p === '/tokens.css' || p === '/favicon.svg') return file(res, p);

    const me = await who(req);
    if (!me) {
      if (p.startsWith('/api/')) return json(res, 401, { error: 'Sign in first.' });
      if (oidc.configured()) return go(res, '/auth/login?next=' + encodeURIComponent(p + url.search));
      return send(res, 403, page('Not set up', 'Sign-in isn’t set up yet: add the OIDC lines to <code>.env</code> (or DEV_EMAIL on your own computer).'));
    }

    // the room's own API goes here
    if (p === '/api/me' && req.method === 'GET') return json(res, 200, { email: me.email, name: me.name || '', rooms: await hub.rooms(me.email) });
    if (p.startsWith('/api/')) return json(res, 404, { error: 'No such call.' });

    return file(res, p === '/' ? '/index.html' : p);
  } catch (e) {
    console.error(new Date().toISOString(), req.method, p, e);
    if (res.headersSent) return res.end();
    return p.startsWith('/api/') ? json(res, 500, { error: 'Something went wrong.' }) : send(res, 500, page('Something went wrong', 'Nothing was lost. Try again in a moment.'));
  }
}

function file(res, p) {
  const f = path.normalize(path.join(PUBLIC, decodeURIComponent(p)));
  if (!f.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(f, (err, buf) => {
    if (err) return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, idx) => (e2 ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, idx)));
    send(res, 200, buf, MIME[path.extname(f)] || 'application/octet-stream', { 'Cache-Control': 'no-cache' });
  });
}

if (require.main === module) {
  if (PROD && !oidc.configured()) { console.error('__NAME__ needs OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and APP_URL in .env (Pocket ID).'); process.exit(1); }
  if (devMode()) console.warn(`Development mode: everyone is ${DEV_EMAIL}. Never run this way on the box.`);
  const server = http.createServer((req, res) => { handle(req, res); });
  server.listen(PORT, () => console.log(`__NAME__ is listening on port ${PORT}.`));
  hub.start(JSON.parse(fs.readFileSync(path.join(PUBLIC, 'version.json'), 'utf8')).version);
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
}

module.exports = { handle, crypto };
