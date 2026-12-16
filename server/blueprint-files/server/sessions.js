'use strict';
/* Sign-in sessions: a random token in the browser's cookie, only its hash kept here (DATA_DIR/sessions.json). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'sessions.json');
const DAYS = Math.min(Math.max(+process.env.SESSION_DAYS || 30, 1), 90);
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');

fs.mkdirSync(DATA_DIR, { recursive: true });
let list = {};
try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { list = {}; }
let timer = null;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const now = Date.now();
    for (const [k, v] of Object.entries(list)) if (v.exp < now) delete list[k];
    try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(list), { mode: 0o600 }); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { console.error('sessions', e.message); }
  }, 200);
}

function create({ email, name }) {
  const tok = crypto.randomBytes(32).toString('base64url');
  list[sha(tok)] = { email, name: name || '', exp: Date.now() + DAYS * 864e5 };
  save();
  return tok;
}
function get(tok) {
  if (!tok || tok.length > 100) return null;
  const s = list[sha(tok)];
  return s && s.exp > Date.now() ? { email: s.email, name: s.name } : null;
}
function end(tok) { if (tok && list[sha(tok)]) { delete list[sha(tok)]; save(); } }

module.exports = { create, get, end, DAYS };
