'use strict';
/* Every request to the Hub. People sign in with their passkey through Pocket ID (/auth/*, server/oidc.js) and get a
   Hub session (checked in access.js); rooms (apps) call the /api/app/* routes with their own key. */
const fs = require('fs');
const path = require('path');
const C = require('./config');
const db = require('./db');
const access = require('./access');
const { who } = access;
const oidc = require('./oidc');
const P = require('./pages');
const updates = require('./updates');
const sb = require('./switchboard');
const bp = require('./blueprint');
const builder = require('./builder');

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
const redirect = (res, to, extra = {}) => { res.writeHead(303, { Location: to, 'Cache-Control': 'no-store', ...SECURITY, ...extra }); res.end(); };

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
  member: 'Added to the family.', reset: 'Sign-in reset. Their next Pocket ID sign-in links the account again.', removed: 'Taken off the list.', role: 'Role saved.',
  keys: 'Keys saved.', app: 'Room added.', appgone: 'Room removed.',
  repo: 'Repo saved.', plan: 'Saved. The room picks this up the next time its deploy script runs.', checked: 'Checked GitHub.',
  shared: 'Key saved.', ai: 'Switchboard saved.', connections: 'Addresses saved.', sharedgone: 'Key removed.',
};

function adminPage(res, me, extra = {}, status = 200) {
  return send(res, status, P.admin({ me, members: db.members(), apps: db.apps(), access: db.accessList(), ...extra }));
}
const keyNote = (a, token) => ({
  html: `The key for ${P.esc(a.name)} is below. It’s shown once: put it in that room’s <code>.env</code> as <code>HUB_KEY</code>, with <code>HUB_URL</code> set to this Hub’s address.<br><br><code data-key="${P.esc(token)}">${P.esc(token)}</code>`,
});

async function switchboardPage(me, extra = {}) {
  const [models, loaded] = await Promise.all([sb.models(true), sb.loaded()]);
  const apps = db.apps().filter(a => a.kind === 'built');
  return P.switchboard({
    me, cfg: sb.cfg(), defaults: sb.DEFAULTS, models, loaded, status: sb.status(), hasClaude: !!sb.claudeKey(),
    rooms: apps.map(a => ({ id: a.id, name: a.name, model: sb.roomModel(a.id), fallback: sb.roomFallback(a.id) })),
    summary: db.aiSummary(7), recent: db.aiRecent(40), names: new Map(db.apps().map(a => [a.id, a.name])), ...extra,
  });
}

const updatesPage = (me, extra) => P.updates({ me, apps: db.apps().map(a => ({ ...a, releases: db.releases(a.id), plan: db.plan(a) })), ...extra });

async function admin(req, res, url, me) {
  const p = url.pathname;
  const done = NOTES[url.searchParams.get('done')] ? { text: NOTES[url.searchParams.get('done')] } : null;
  if (req.method === 'GET' && p === '/admin') return adminPage(res, me, { note: done });
  if (req.method === 'GET' && p === '/admin/updates') return send(res, 200, updatesPage(me, { note: done }));
  if (req.method === 'GET' && p === '/admin/switchboard') return send(res, 200, await switchboardPage(me, { note: done }));
  if (req.method === 'GET' && p === '/admin/blueprint') return send(res, 200, P.blueprint({ me, made: bp.listMade(), taken: bp.TAKEN, note: done, connections: await builder.connections() }));
  if (req.method === 'GET' && p === '/admin/blueprint/download') {
    const o = bp.made(url.searchParams.get('id'));
    if (!o) return send(res, 404, P.notFound(me));
    const gz = bp.tarGz(o.id, bp.render(o));
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${o.id}.tar.gz"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(gz);
  }
  if (req.method === 'GET' && p === '/admin/blueprint/room') {
    const o = bp.made(url.searchParams.get('id'));
    if (!o) return send(res, 404, P.notFound(me));
    return send(res, 200, P.blueprintMade({ me, o, steps: bp.steps(o, null), job: builder.job(o.id), STEPS: builder.STEPS }));
  }
  if (req.method === 'GET' && p === '/admin/keys') return send(res, 200, P.sharedKeys({ me, keys: db.keys(), apps: db.apps(), note: done }));
  if (req.method !== 'POST') return send(res, 404, P.notFound(me));
  if (!sameOrigin(req)) return send(res, 403, P.notAdmin(me));
  const f = await formBody(req);
  try {
    switch (p) {
      case '/admin/members/add': db.addMember({ email: f.get('email'), name: f.get('name'), role: f.get('role') }); return redirect(res, '/admin?done=member');
      case '/admin/members/remove': db.removeMember(f.get('email'), me.email); return redirect(res, '/admin?done=removed');
      case '/admin/members/role': db.setRole(f.get('email'), f.get('role')); return redirect(res, '/admin?done=role');
      case '/admin/members/reset': {
        const m = db.member(f.get('email'));
        if (!m) throw new db.HubError('They’re not in the family list.', 404);
        db.forgetAccount(m.email); db.endSessionsFor(m.email);
        return redirect(res, '/admin?done=reset');
      }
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
      case '/admin/switchboard/save': sb.save(f, db.apps()); return redirect(res, '/admin/switchboard?done=ai');
      case '/admin/blueprint/make': {
        const o = bp.check({ name: f.get('name'), id: f.get('id'), about: f.get('about'), sub: f.get('sub'), port: f.get('port'), where: f.get('where'), owner: f.get('owner') });
        if (db.app(o.id) || bp.made(o.id)) throw new db.HubError(`There’s already a room called ${o.id}.`);
        bp.saveMade(o);
        builder.run(o.id).catch(e => console.error('add a room', e));
        return redirect(res, `/admin/blueprint/room?id=${encodeURIComponent(o.id)}`);
      }
      case '/admin/blueprint/run': {
        if (!bp.made(f.get('id'))) throw new db.HubError('No such room.', 404);
        builder.run(f.get('id')).catch(e => console.error('add a room', e));
        return redirect(res, `/admin/blueprint/room?id=${encodeURIComponent(f.get('id'))}`);
      }
      case '/admin/blueprint/connections': builder.saveConnections(f); return redirect(res, '/admin/blueprint?done=connections');
      case '/admin/keys/save': db.saveKey({ name: f.get('name'), value: f.get('value'), note: f.get('note'), apps: f.getAll('app') }); return redirect(res, '/admin/keys?done=shared');
      case '/admin/keys/remove': db.removeKey(f.get('name')); return redirect(res, '/admin/keys?done=sharedgone');
      default: return send(res, 404, P.notFound(me));
    }
  } catch (e) {
    if (e.friendly && p.startsWith('/admin/updates/')) return send(res, e.status, updatesPage(me, { error: e.message }));
    if (e.friendly && p.startsWith('/admin/switchboard/')) return send(res, e.status, await switchboardPage(me, { error: e.message }));
    if (e.friendly && p.startsWith('/admin/blueprint/')) return send(res, e.status, P.blueprint({ me, made: bp.listMade(), taken: bp.TAKEN, error: e.message, form: Object.fromEntries(f), connections: await builder.connections() }));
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
  // Switchboard: the House's AI, one queue for the GPU (server/switchboard.js)
  if (req.method === 'POST' && sub === 'ai/chat') {
    let b;
    try { b = JSON.parse(await readBody(req, 4 * 1024 * 1024) || '{}'); } catch (e) { if (e.friendly) throw e; throw new db.HubError('That wasn’t valid JSON.'); }
    return json(res, 200, await sb.chat(app, b));
  }
  if (req.method === 'GET' && sub === 'ai/models') {
    const m = await sb.models();
    return json(res, 200, { up: m.up, default: sb.roomModel(app.id) || sb.cfg().model, models: m.models.map(x => x.name), fallback: sb.roomFallback(app.id) && !!sb.claudeKey() });
  }
  if (sub.startsWith('ai/ollama/')) {
    const raw = req.method === 'POST' ? await readBody(req, 8 * 1024 * 1024) : '';
    return sb.passthrough(app, sub.slice('ai/ollama/'.length), req, res, raw);
  }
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

// signing in and out with Pocket ID
async function auth(req, res, url) {
  const p = url.pathname;
  if (p === '/auth/login' && req.method === 'GET') {
    if (!oidc.configured()) return send(res, 403, P.signedOut());
    let go;
    try { go = await oidc.start(url.searchParams.get('next')); } catch (e) {
      console.error(new Date().toISOString(), 'sign-in provider', e.message);
      return send(res, 503, P.signInProblem('Pocket ID can’t be reached right now. Check that it’s running, then try again.'));
    }
    return redirect(res, go.url, { 'Set-Cookie': access.setCookie(access.STATE(), go.state, 600) });
  }
  if (p === '/auth/callback' && req.method === 'GET') {
    if (!oidc.configured()) return send(res, 403, P.signedOut());
    const clear = { 'Set-Cookie': access.setCookie(access.STATE(), '', 0) };
    if (url.searchParams.get('error')) return send(res, 400, P.signInProblem('The sign-in didn’t finish. Nothing changed.'), undefined, clear);
    let id;
    try {
      id = await oidc.finish({ code: url.searchParams.get('code'), state: url.searchParams.get('state'), browserState: access.cookie(req, access.STATE()) });
    } catch (e) {
      if (e instanceof oidc.SignInError) return send(res, 400, P.signInProblem(P.esc(e.message)), undefined, clear);
      console.error(new Date().toISOString(), 'sign-in', e.message);
      return send(res, 503, P.signInProblem('Pocket ID can’t be reached right now. Check that it’s running, then try again.'), undefined, clear);
    }
    if (!db.member(id.email)) return send(res, 403, P.notFamily(id.email), undefined, clear);
    if (!db.bindAccount(id.email, id.sub)) {
      console.warn(new Date().toISOString(), `sign-in refused: ${id.email} came from a different Pocket ID account than before`);
      return send(res, 403, P.signInProblem(`${P.esc(id.email)} is already linked to a different Pocket ID account. An admin can reset it on the Family page.`), undefined, clear);
    }
    const token = db.newSession(id.email, C.SESSION_DAYS);
    return redirect(res, id.next, { 'Set-Cookie': [clear['Set-Cookie'], access.setCookie(access.SESSION(), token, C.SESSION_DAYS * 86400)] });
  }
  if (p === '/auth/logout' && req.method === 'POST') {
    if (!sameOrigin(req)) return send(res, 403, P.signedOut());
    db.endSession(access.cookie(req, access.SESSION()));
    return send(res, 200, P.signedOutDone(), undefined, { 'Set-Cookie': access.setCookie(access.SESSION(), '', 0) });
  }
  return send(res, 404, P.notFound(null));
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
    if (p.startsWith('/auth/')) return await auth(req, res, url);

    const id = await who(req);
    if (!id) {
      if (p.startsWith('/api/')) return json(res, 401, { error: 'Sign in first.' });
      if (oidc.configured() && req.method === 'GET') return redirect(res, '/auth/login?next=' + encodeURIComponent(p + url.search));
      return send(res, 403, P.signedOut());
    }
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
    if (e.friendly && res.headersSent) return res.end();
    if (e.friendly) return p.startsWith('/api/') ? json(res, e.status, { error: e.message }) : send(res, e.status, P.oops(me));
    console.error(new Date().toISOString(), req.method, p, e);
    if (res.headersSent) return res.end();
    return p.startsWith('/api/') ? json(res, 500, { error: 'The Hub tripped over something.' }) : send(res, 500, P.oops(me));
  }
}

module.exports = { handle };
