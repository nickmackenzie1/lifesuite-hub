'use strict';
/* The hub's own small database: family members, the apps (rooms) on the shelf, who can open which, each room's
   releases and update plan, and the shared keys (API keys pasted once, handed to the rooms allowed them).
   It never holds an app's own data. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const C = require('./config');

class HubError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; this.friendly = true; }
}

fs.mkdirSync(C.DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(C.DATA_DIR, 'hub.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS members (
  email TEXT PRIMARY KEY,
  name  TEXT NOT NULL DEFAULT '',
  role  TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  added INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS apps (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  url        TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'built' CHECK (kind IN ('built', 'plugged')),
  about      TEXT NOT NULL DEFAULT '',
  room       INTEGER,
  token_hash TEXT,
  version    TEXT,
  last_seen  INTEGER,
  added      INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS access (
  email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE,
  app   TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  PRIMARY KEY (email, app)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS releases (
  app       TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  tag       TEXT NOT NULL,
  name      TEXT NOT NULL DEFAULT '',
  notes     TEXT NOT NULL DEFAULT '',
  url       TEXT NOT NULL DEFAULT '',
  published INTEGER,
  PRIMARY KEY (app, tag)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS keys (
  name    TEXT PRIMARY KEY,
  value   TEXT NOT NULL,
  note    TEXT NOT NULL DEFAULT '',
  updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  email      TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE ON UPDATE CASCADE,
  created    INTEGER NOT NULL,
  expires    INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ai_log (
  id         INTEGER PRIMARY KEY,
  at         INTEGER NOT NULL,
  app        TEXT NOT NULL,
  engine     TEXT NOT NULL,
  model      TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL DEFAULT '',
  priority   TEXT NOT NULL DEFAULT '',
  wait_ms    INTEGER NOT NULL DEFAULT 0,
  run_ms     INTEGER NOT NULL DEFAULT 0,
  tokens_in  INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  ok         INTEGER NOT NULL DEFAULT 1,
  note       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ai_log_at ON ai_log(at);
CREATE TABLE IF NOT EXISTS key_access (
  name TEXT NOT NULL REFERENCES keys(name) ON DELETE CASCADE,
  app  TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  PRIMARY KEY (name, app)
) WITHOUT ROWID;
`);
// columns added after the first release
{
  const have = new Set(db.prepare('PRAGMA table_info(apps)').all().map(c => c.name));
  const add = { repo: 'TEXT', auto: 'INTEGER NOT NULL DEFAULT 1', pinned: 'TEXT', checked: 'INTEGER', check_error: 'TEXT' };
  for (const [c, t] of Object.entries(add)) if (!have.has(c)) db.exec(`ALTER TABLE apps ADD COLUMN ${c} ${t}`);
  // the Pocket ID account a member signed in with first; later sign-ins with the same email must be that account
  const mem = new Set(db.prepare('PRAGMA table_info(members)').all().map(c => c.name));
  if (!mem.has('oidc_sub')) db.exec('ALTER TABLE members ADD COLUMN oidc_sub TEXT');
}

const now = () => Date.now();
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const cleanEmail = e => String(e || '').trim().toLowerCase();
function checkEmail(e) {
  e = cleanEmail(e);
  if (!EMAIL.test(e) || e.length > 200) throw new HubError('That doesn’t look like an email address.');
  return e;
}
const clip = (s, n) => String(s || '').trim().slice(0, n);

/* members */
const member = email => db.prepare('SELECT email, name, role, added FROM members WHERE email = ?').get(cleanEmail(email)) || null;
const members = () => db.prepare("SELECT email, name, role, added, oidc_sub IS NOT NULL AS linked FROM members ORDER BY role = 'admin' DESC, name, email").all();
const adminCount = () => db.prepare("SELECT COUNT(*) AS n FROM members WHERE role = 'admin'").get().n;

function addMember({ email, name, role }) {
  email = checkEmail(email);
  role = role === 'admin' ? 'admin' : 'member';
  if (member(email)) throw new HubError('They’re already in the family list.');
  db.prepare('INSERT INTO members (email, name, role, added) VALUES (?, ?, ?, ?)').run(email, clip(name, 60), role, now());
  return member(email);
}
function setRole(email, role) {
  const m = member(email);
  if (!m) throw new HubError('There’s nobody by that address.');
  role = role === 'admin' ? 'admin' : 'member';
  if (m.role === 'admin' && role !== 'admin' && adminCount() <= 1) throw new HubError('The House needs at least one admin.');
  db.prepare('UPDATE members SET role = ? WHERE email = ?').run(role, m.email);
}
function removeMember(email, byEmail) {
  const m = member(email);
  if (!m) return;
  if (m.email === cleanEmail(byEmail)) throw new HubError('You can’t take yourself off the list. Ask another admin.');
  if (m.role === 'admin' && adminCount() <= 1) throw new HubError('The House needs at least one admin.');
  db.prepare('DELETE FROM members WHERE email = ?').run(m.email);
}
// the first admin from .env is always on the list and always an admin, so nobody can lock the house out
function ensureAdmin(email) {
  if (!email) return;
  email = checkEmail(email);
  if (!member(email)) db.prepare("INSERT INTO members (email, name, role, added) VALUES (?, '', 'admin', ?)").run(email, now());
  else db.prepare("UPDATE members SET role = 'admin' WHERE email = ?").run(email);
}

/* sign-in: which Pocket ID account belongs to which member, and Hub sessions (only a hash of each is kept) */
function bindAccount(email, sub) {
  const m = db.prepare('SELECT email, oidc_sub FROM members WHERE email = ?').get(cleanEmail(email));
  if (!m) return false;
  if (!m.oidc_sub) { db.prepare('UPDATE members SET oidc_sub = ? WHERE email = ?').run(String(sub), m.email); return true; }
  return m.oidc_sub === String(sub);
}
function forgetAccount(email) { db.prepare('UPDATE members SET oidc_sub = NULL WHERE email = ?').run(cleanEmail(email)); }
const hasAccount = email => !!(db.prepare('SELECT oidc_sub FROM members WHERE email = ?').get(cleanEmail(email)) || {}).oidc_sub;
function newSession(email, days) {
  const token = newToken();
  const t = now();
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(t);
  db.prepare('INSERT INTO sessions (token_hash, email, created, expires) VALUES (?, ?, ?, ?)').run(hash(token), cleanEmail(email), t, t + days * 864e5);
  return token;
}
function session(token) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const s = db.prepare('SELECT email, expires FROM sessions WHERE token_hash = ?').get(hash(token));
  return s && s.expires > now() ? s.email : null;
}
const endSession = token => { if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(token)); };
const endSessionsFor = email => db.prepare('DELETE FROM sessions WHERE email = ?').run(cleanEmail(email));

/* apps */
const APP_COLS = 'id, name, url, kind, about, room, version, last_seen, added, repo, auto, pinned, checked, check_error';
const app = id => db.prepare(`SELECT ${APP_COLS} FROM apps WHERE id = ?`).get(String(id || '')) || null;
const apps = () => db.prepare(`SELECT ${APP_COLS} FROM apps ORDER BY room IS NULL, room, name`).all();

function checkApp({ id, name, url, kind, about, room }) {
  id = String(id || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(id)) throw new HubError('The short name is lower-case letters, numbers and dashes, like “stereo”.');
  name = clip(name, 40);
  if (!name) throw new HubError('Give the room a name.');
  url = String(url || '').trim();
  let u;
  try { u = new URL(url); } catch { throw new HubError('The address needs to be a full web address, like https://stereo.mackenzie.house.'); }
  if (!/^https?:$/.test(u.protocol)) throw new HubError('The address needs to start with https://.');
  room = room === '' || room == null ? null : Math.trunc(Number(room));
  if (room !== null && !(room >= 1 && room <= 99)) throw new HubError('Room numbers go from 1 to 99.');
  return { id, name, url: u.href.replace(/\/$/, ''), kind: kind === 'plugged' ? 'plugged' : 'built', about: clip(about, 140), room };
}
function addApp(input) {
  const a = checkApp(input);
  if (app(a.id)) throw new HubError('There’s already a room with that short name.');
  const token = a.kind === 'built' ? newToken() : null;
  db.prepare('INSERT INTO apps (id, name, url, kind, about, room, token_hash, added) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(a.id, a.name, a.url, a.kind, a.about, a.room, token ? hash(token) : null, now());
  return { app: app(a.id), token };
}
function newAppToken(id) {
  const a = app(id);
  if (!a) throw new HubError('There’s no room by that name.');
  if (a.kind !== 'built') throw new HubError('Plugged-in apps don’t talk to the Hub, so they don’t need a key.');
  const token = newToken();
  db.prepare('UPDATE apps SET token_hash = ? WHERE id = ?').run(hash(token), a.id);
  return { app: a, token };
}
const removeApp = id => db.prepare('DELETE FROM apps WHERE id = ?').run(String(id || ''));
function appByToken(token) {
  if (!token || token.length > 200) return null;
  return db.prepare(`SELECT ${APP_COLS} FROM apps WHERE token_hash = ?`).get(hash(token)) || null;
}
const hello = (id, version) => db.prepare('UPDATE apps SET version = ?, last_seen = ? WHERE id = ?').run(version || null, now(), id);

/* updates: the Hub only records what each room should run; the room's own deploy script asks and does it */
const vtag = v => (v ? (/^v/i.test(v) ? v : 'v' + v) : null);
function setRepo(id, repo) {
  const a = app(id);
  if (!a) throw new HubError('There’s no room by that name.');
  repo = String(repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
  if (repo && !/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repo)) throw new HubError('The repo is owner/name, like nickmackenzie1/keeper.');
  db.prepare('UPDATE apps SET repo = ?, checked = NULL, check_error = NULL WHERE id = ?').run(repo || null, a.id);
  if (!repo) db.prepare('DELETE FROM releases WHERE app = ?').run(a.id);
}
function setPlan(id, auto, pinned) {
  const a = app(id);
  if (!a) throw new HubError('There’s no room by that name.');
  pinned = pinned ? String(pinned) : null;
  if (!auto && pinned && !db.prepare('SELECT 1 FROM releases WHERE app = ? AND tag = ?').get(a.id, pinned)) {
    throw new HubError('That version isn’t one of the room’s releases.');
  }
  db.prepare('UPDATE apps SET auto = ?, pinned = ? WHERE id = ?').run(auto ? 1 : 0, auto ? null : pinned, a.id);
}
// what the room's deploy script should do: follow stable, go to (or stay on) one tag, or leave things as they are
function plan(a) {
  if (a.auto) return { follow: 'stable' };
  const tag = a.pinned || vtag(a.version);
  return tag ? { follow: 'tag', tag } : { follow: 'stay' };
}
function saveReleases(id, list, error) {
  db.exec('BEGIN');
  try {
    if (list) {
      db.prepare('DELETE FROM releases WHERE app = ?').run(id);
      const ins = db.prepare('INSERT OR REPLACE INTO releases (app, tag, name, notes, url, published) VALUES (?, ?, ?, ?, ?, ?)');
      for (const r of list) ins.run(id, r.tag, r.name, r.notes, r.url, r.published);
    }
    db.prepare('UPDATE apps SET checked = ?, check_error = ? WHERE id = ?').run(now(), error || null, id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const releases = id => db.prepare('SELECT tag, name, notes, url, published FROM releases WHERE app = ? ORDER BY published DESC, tag DESC').all(id);

/* shared keys: values go to rooms (server to server) and never back to a browser */
const KEYNAME = /^[A-Z][A-Z0-9_]{1,63}$/;
function saveKey({ name, value, note, apps: appIds }) {
  name = String(name || '').trim().toUpperCase();
  if (!KEYNAME.test(name)) throw new HubError('Key names are capitals, numbers and underscores, like DISCOGS_TOKEN.');
  value = String(value ?? '').trim();
  const had = db.prepare('SELECT 1 FROM keys WHERE name = ?').get(name);
  if (!value && !had) throw new HubError('Paste the key’s value.');
  if (value.length > 4000) throw new HubError('That value is longer than the Hub keeps.');
  const known = new Set(apps().map(a => a.id));
  const want = [...new Set(appIds || [])].filter(id => known.has(id));
  db.exec('BEGIN');
  try {
    if (had) {
      if (value) db.prepare('UPDATE keys SET value = ?, note = ?, updated = ? WHERE name = ?').run(value, clip(note, 140), now(), name);
      else db.prepare('UPDATE keys SET note = ? WHERE name = ?').run(clip(note, 140), name);
    } else db.prepare('INSERT INTO keys (name, value, note, updated) VALUES (?, ?, ?, ?)').run(name, value, clip(note, 140), now());
    db.prepare('DELETE FROM key_access WHERE name = ?').run(name);
    const ins = db.prepare('INSERT INTO key_access (name, app) VALUES (?, ?)');
    for (const id of want) ins.run(name, id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
// names, notes and who may read them; never the values
const keys = () => db.prepare('SELECT name, note, updated FROM keys ORDER BY name').all().map(k => ({
  ...k, apps: db.prepare('SELECT app FROM key_access WHERE name = ? ORDER BY app').all(k.name).map(r => r.app),
}));
const removeKey = name => db.prepare('DELETE FROM keys WHERE name = ?').run(String(name || ''));
const keysFor = appId => Object.fromEntries(db.prepare(
  'SELECT k.name, k.value FROM keys k JOIN key_access x ON x.name = k.name WHERE x.app = ? ORDER BY k.name').all(appId).map(r => [r.name, r.value]));
const keyValue = name => (db.prepare('SELECT value FROM keys WHERE name = ?').get(name) || {}).value || '';

/* settings: small values the admin pages change (Switchboard's models, fallback and so on) */
const setting = (k, def = '') => { const r = db.prepare('SELECT v FROM settings WHERE k = ?').get(String(k)); return r ? r.v : def; };
function setSetting(k, v) {
  v = String(v ?? '').trim();
  if (v === '') db.prepare('DELETE FROM settings WHERE k = ?').run(String(k));
  else db.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(String(k), v.slice(0, 2000));
}

const settingsLike = prefix => db.prepare("SELECT k, v FROM settings WHERE k LIKE ? ESCAPE '\\' ORDER BY k").all(String(prefix).replace(/[\\%_]/g, c => '\\' + c) + '%');

/* Switchboard's log: what each room asked the AI for, how long it waited and ran, and the token counts. Never the
   prompt or the answer (those are the room's own data). Kept 30 days. */
function logAI(e) {
  db.prepare(`INSERT INTO ai_log (at, app, engine, model, kind, priority, wait_ms, run_ms, tokens_in, tokens_out, ok, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(now(), String(e.app), String(e.engine), String(e.model || '').slice(0, 80),
    String(e.kind || ''), String(e.priority || ''), Math.round(e.wait_ms || 0), Math.round(e.run_ms || 0),
    Math.round(e.tokens_in || 0), Math.round(e.tokens_out || 0), e.ok === false ? 0 : 1, String(e.note || '').slice(0, 200));
  if (Math.random() < 0.02) db.prepare('DELETE FROM ai_log WHERE at < ?').run(now() - 30 * 864e5);
}
const aiRecent = (n = 40) => db.prepare('SELECT * FROM ai_log ORDER BY id DESC LIMIT ?').all(n);
const aiSummary = (days = 7) => db.prepare(`SELECT app, COUNT(*) AS n, SUM(engine = 'claude') AS claude, SUM(ok = 0) AS failed,
  CAST(AVG(wait_ms) AS INTEGER) AS wait, CAST(AVG(run_ms) AS INTEGER) AS run, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout
  FROM ai_log WHERE at > ? GROUP BY app ORDER BY n DESC`).all(now() - days * 864e5);

/* access */
const canOpen = (m, appId) => !!m && (m.role === 'admin'
  || !!db.prepare('SELECT 1 FROM access WHERE email = ? AND app = ?').get(m.email, appId));
const appsFor = m => !m ? [] : m.role === 'admin' ? apps()
  : db.prepare(`SELECT ${APP_COLS.split(', ').map(c => 'a.' + c).join(', ')} FROM apps a JOIN access x ON x.app = a.id
      WHERE x.email = ? ORDER BY a.room IS NULL, a.room, a.name`).all(m.email);
const accessList = () => db.prepare('SELECT email, app FROM access').all();
function setAccess(email, appIds) {
  const m = member(email);
  if (!m) throw new HubError('There’s nobody by that address.');
  const known = new Set(apps().map(a => a.id));
  const want = [...new Set(appIds)].filter(id => known.has(id));
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM access WHERE email = ?').run(m.email);
    const ins = db.prepare('INSERT INTO access (email, app) VALUES (?, ?)');
    for (const id of want) ins.run(m.email, id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = {
  HubError, member, members, addMember, setRole, removeMember, ensureAdmin,
  bindAccount, forgetAccount, hasAccount, newSession, session, endSession, endSessionsFor,
  app, apps, addApp, newAppToken, removeApp, appByToken, hello,
  canOpen, appsFor, accessList, setAccess,
  setRepo, setPlan, plan, saveReleases, releases, vtag,
  saveKey, keys, removeKey, keysFor, keyValue,
  setting, setSetting, settingsLike, logAI, aiRecent, aiSummary,
};
