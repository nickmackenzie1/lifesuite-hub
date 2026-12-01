'use strict';
/* The hub's own small database: family members, the apps (rooms) on the shelf, and who can open which.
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
`);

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
const members = () => db.prepare("SELECT email, name, role, added FROM members ORDER BY role = 'admin' DESC, name, email").all();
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

/* apps */
const APP_COLS = 'id, name, url, kind, about, room, version, last_seen, added';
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
  app, apps, addApp, newAppToken, removeApp, appByToken, hello,
  canOpen, appsFor, accessList, setAccess,
};
