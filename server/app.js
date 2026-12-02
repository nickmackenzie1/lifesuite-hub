'use strict';
/* Every request to the Hub. People come in through Cloudflare (checked in access.js); rooms (apps) call the
   /api/app/* routes with their own key. */
const fs = require('fs');
const path = require('path');
const C = require('./config');
const db = require('./db');
const { who } = require('./access');
const P = require('./pages');
const updates = require('./updates');

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
};
function send(res, code, body, type = 'text/html; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY, ...extra });
  res.end(body);
}
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8');
const redirect = (res, to) => { res.writeHead(303, { Location: to, 'Cache-Control': 'no-store', ...SECURITY }); res.end(); };

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const chunks = [];
    req.on('data', c => {
      n += c.length;
      if (n > limit) { reject(new db.HubError('That was more than the Hub accepts.', 413)); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const formBody = async req => new URLSearchParams(await readBody(req));
async function jsonBody(req) {
  const t = await readBody(req);
  try { return t ? JSON.parse(t) : {}; } catch { throw new db.HubError('That wasn’t valid JSON.'); }
}

// a form post must come from the Hub's own pages (cookies ride along on cross-site posts otherwise)
function sameOrigin(req) {
  const o = req.headers.origin;
  if (o) { try { return new URL(o).host === req.headers.host; } catch { return false; } }
  return req.headers['sec-fetch-site'] === 'same-origin';
}

const pub = a => ({ id: a.id, name: a.name, url: a.url, kind: a.kind, about: a.about, room: a.room });

const NOTES = {
  member: 'Added to the family.', removed: 'Taken off the list.', role: 'Role saved.',
  keys: 'Keys saved.', app: 'Room added.', appgone: 'Room removed.',
  repo: 'Repo saved.', plan: 'Saved. The room picks this up the next time its deploy script runs.', checked: 'Checked GitHub.',
  shared: 'Key saved.', sharedgone: 'Key removed.',
};

function adminPage(res, me, extra = {}, status = 200) {
  return send(res, status, P.admin({ me, members: db.members(), apps: db.apps(), access: db.accessList(), ...extra }));
}
const keyNote = (a, token) => ({
  html: `The key for ${P.esc(a.name)} is below. It’s shown once: put it in that room’s <code>.env</code> as <code>HUB_KEY</code>, with <code>HUB_URL</code> set to this Hub’s address.<br><br><code data-key="${P.esc(token)}">${P.esc(token)}</code>`,
});

const updatesPage = (me, extra) => P.updates({ me, apps: db.apps().map(a => ({ ...a, releases: db.releases(a.id), plan: db.plan(a) })), ...extra });

async function admin(req, res, url, me) {
  const p = url.pathname;
  const done = NOTES[url.searchParams.get('done')] ? { text: NOTES[url.searchParams.get('done')] } : null;
  if (req.method === 'GET' && p === '/admin') return adminPage(res, me, { note: done });
  if (req.method === 'GET' && p === '/admin/updates') return send(res, 200, updatesPage(me, { note: done }));
  if (req.method === 'GET' && p === '/admin/keys') return send(res, 200, P.sharedKeys({ me, keys: db.keys(), apps: db.apps(), note: done }));
  if (req.method !== 'POST') return send(res, 404, P.notFound(me));
  if (!sameOrigin(req)) return send(res, 403, P.notAdmin(me));
  const f = await formBody(req);
  try {
    switch (p) {
      case '/admin/members/add': db.addMember({ email: f.get('email'), name: f.get('name'), role: f.get('role') }); return redirect(res, '/admin?done=member');
      case '/admin/members/remove': db.removeMember(f.get('email'), me.email); return redirect(res, '/admin?done=removed');
      case '/admin/members/role': db.setRole(f.get('email'), f.get('role')); return redirect(res, '/admin?done=role');
      case '/admin/access': db.setAccess(f.get('email'), f.getAll('app')); return redirect(res, '/admin?done=keys');
      case '/admin/apps/add': {
        const { app, token } = db.addApp({ id: f.get('id'), name: f.get('name'), url: f.get('url'), kind: f.get('kind'), about: f.get('about'), room: f.get('room') });
        return token ? adminPage(res, me, { note: keyNote(app, token) }) : redirect(res, '/admin?done=app');
      }
      case '/admin/apps/key': { const { app, token } = db.newAppToken(f.get('id')); return adminPage(res, me, { note: keyNote(app, token) }); }
      case '/admin/apps/remove': db.removeApp(f.get('id')); return redirect(res, '/admin?done=appgone');
      case '/admin/updates/repo': {
        db.setRepo(f.get('id'), f.get('repo'));
        const a = db.app(f.get('id'));
        if (a.repo) await updates.check(a);
        return redirect(res, '/admin/updates?done=repo');
      }
      case '/admin/updates/plan': db.setPlan(f.get('id'), f.get('mode') === 'auto', f.get('pinned')); return redirect(res, '/admin/updates?done=plan');
      case '/admin/updates/check': await updates.checkAll(); return redirect(res, '/admin/updates?done=checked');
      case '/admin/keys/save': db.saveKey({ name: f.get('name'), value: f.get('value'), note: f.get('note'), apps: f.getAll('app') }); return redirect(res, '/admin/keys?done=shared');
      case '/admin/keys/remove': db.removeKey(f.get('name')); return redirect(res, '/admin/keys?done=sharedgone');
      default: return send(res, 404, P.notFound(me));
    }
  } catch (e) {
    if (e.friendly && p.startsWith('/admin/updates/')) return send(res, e.status, updatesPage(me, { error: e.message }));
    if (e.friendly && p.startsWith('/admin/keys/')) return send(res, e.status, P.sharedKeys({ me, keys: db.keys(), apps: db.apps(), error: e.message }));
    if (e.friendly) return adminPage(res, me, { error: e.message }, e.status);
    throw e;
  }
}

// rooms ask the Hub: is this person family, may they open me, which rooms can they see; and say hello with a version
async function appApi(req, res, url) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  const app = m && db.appByToken(m[1]);
  if (!app) return json(res, 401, { error: 'The Hub doesn’t recognise this room’s key.' });
  const sub = url.pathname.slice('/api/app/'.length);
  if (req.method === 'GET' && sub === 'member') {
    const mem = db.member(url.searchParams.get('email') || '');
    return json(res, 200, {
      member: mem ? { email: mem.email, name: mem.name, role: mem.role } : null,
      allowed: db.canOpen(mem, app.id),
    });
  }
  if (req.method === 'GET' && sub === 'directory') {
    const mem = db.member(url.searchParams.get('email') || '');
    return json(res, 200, { rooms: db.appsFor(mem).map(pub) });
  }
  if (req.method === 'POST' && sub === 'hello') {
    const b = await jsonBody(req);
    db.hello(app.id, String(b.version || '').slice(0, 40));
    return json(res, 200, { ok: true, hub: P.version(), room: app.id });
  }
  // which version to run: { follow: 'stable' } | { follow: 'tag', tag } | { follow: 'stay' }; asked by the room's deploy.sh
  if (req.method === 'GET' && sub === 'update') return json(res, 200, db.plan(app));
  // the shared keys this room is allowed, by name
  if (req.method === 'GET' && sub === 'keys') return json(res, 200, { keys: db.keysFor(app.id) });
  return json(res, 404, { error: 'The Hub has no such call.' });
}

const CSS = path.join(C.PUBLIC_DIR, 'hub.css');

async function handle(req, res) {
  const url = new URL(req.url, 'http://hub');
  const p = url.pathname;
  let me = null;
  try {
    if (p === '/healthz') return send(res, 200, 'ok', 'text/plain; charset=utf-8');
    if (p === '/hub.css' && req.method === 'GET') return send(res, 200, fs.readFileSync(CSS), 'text/css; charset=utf-8', { 'Cache-Control': 'public, max-age=300' });
    if (p.startsWith('/api/app/')) return await appApi(req, res, url);

    const id = await who(req);
    if (!id) return send(res, 403, P.signedOut());
    me = db.member(id.email);
    if (!me) return send(res, 403, P.notFamily(id.email));

    if (p === '/' && req.method === 'GET') return send(res, 200, P.home(me, db.appsFor(me)));
    if (p === '/api/me' && req.method === 'GET') return json(res, 200, { email: me.email, name: me.name, role: me.role, rooms: db.appsFor(me).map(pub) });
    if (p === '/admin' || p.startsWith('/admin/')) {
      if (me.role !== 'admin') return send(res, 403, P.notAdmin(me));
      return await admin(req, res, url, me);
    }
    return send(res, 404, P.notFound(me));
  } catch (e) {
    if (e.friendly) return p.startsWith('/api/') ? json(res, e.status, { error: e.message }) : send(res, e.status, P.oops(me));
    console.error(new Date().toISOString(), req.method, p, e);
    if (res.headersSent) return res.end();
    return p.startsWith('/api/') ? json(res, 500, { error: 'The Hub tripped over something.' }) : send(res, 500, P.oops(me));
  }
}

module.exports = { handle };
