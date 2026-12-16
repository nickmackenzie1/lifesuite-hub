'use strict';
/* Talking to the Hub (docs/ROOMS.md in lifesuite-hub), server to server with HUB_KEY. Answers are remembered so
   __NAME__ keeps working when the Hub is away: a person the Hub said yes to stays in for 12 hours after the Hub
   stops answering, and if the Hub has never answered, Pocket ID's say-so is enough. */
const URL_ = String(process.env.HUB_URL || '').replace(/\/+$/, '');
const KEY = String(process.env.HUB_KEY || '');
const on = () => !!(URL_ && KEY);

async function call(p, init = {}) {
  const r = await fetch(URL_ + p, { ...init, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(init.timeout || 5000) });
  if (!r.ok) throw new Error(`Hub: HTTP ${r.status}`);
  return r.json();
}

const memo = new Map(); // email → { allowed, rooms, at }
const KEEP = 12 * 3600e3;

async function allowed(email) {
  if (!on()) return true;
  try {
    const j = await call(`/api/app/member?email=${encodeURIComponent(email)}`);
    memo.set(email, { ...(memo.get(email) || {}), allowed: !!j.allowed, at: Date.now() });
    return !!j.allowed;
  } catch (e) {
    const m = memo.get(email);
    if (m && Date.now() - m.at < KEEP) return m.allowed;
    console.warn(`${e.message}; letting ${email} in on Pocket ID's say-so`);
    return true;
  }
}
async function rooms(email) {
  if (!on()) return [];
  try {
    const j = await call(`/api/app/directory?email=${encodeURIComponent(email)}`);
    memo.set(email, { ...(memo.get(email) || {}), rooms: j.rooms, at: Date.now() });
    return j.rooms || [];
  } catch { return (memo.get(email) || {}).rooms || []; }
}
// the shared keys ticked for this room in the Hub (server side only, never to a browser)
let keyMemo = {};
async function keys() {
  if (!on()) return keyMemo;
  try { keyMemo = (await call('/api/app/keys')).keys || {}; } catch { /* keep the last ones */ }
  return keyMemo;
}
// "I'm up, on version X", at start and every five minutes
function start(version) {
  if (!on()) return;
  const hello = () => call('/api/app/hello', { method: 'POST', body: JSON.stringify({ version }) }).catch(() => {});
  hello();
  setInterval(hello, 5 * 60e3).unref();
}

module.exports = { on, call, allowed, rooms, keys, start, URL: URL_, KEY };
