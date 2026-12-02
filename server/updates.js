'use strict';
/* Reads each room's releases from GitHub (the patch notes are the real release notes, as written there) and keeps
   them in the Hub's database. The Hub never updates a room itself: it only records which version a room should run,
   and the room's own deploy.sh asks (GET /api/app/update) and does it, with its own health check and rollback. */
const C = require('./config');
const db = require('./db');

const EVERY = 6 * 60 * 60 * 1000;

async function check(a) {
  if (!a.repo) return;
  const token = C.GITHUB_TOKEN || db.keyValue('GITHUB_TOKEN');
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'the-house-hub', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const r = await fetch(`${C.GITHUB_API}/repos/${a.repo}/releases?per_page=12`, { headers, signal: AbortSignal.timeout(10000) });
    if (r.status === 404) return db.saveReleases(a.id, null, token ? 'GitHub doesn’t know that repo, or the token can’t see it.' : 'GitHub doesn’t know that repo. If it’s private, the Hub needs a GITHUB_TOKEN.');
    if (!r.ok) return db.saveReleases(a.id, null, `GitHub answered ${r.status}. The Hub will try again later.`);
    const list = (await r.json()).filter(x => !x.draft && x.tag_name).map(x => ({
      tag: String(x.tag_name).slice(0, 60),
      name: String(x.name || '').slice(0, 120),
      notes: String(x.body || '').slice(0, 20000),
      url: /^https:\/\//.test(x.html_url || '') ? x.html_url : '',
      published: Date.parse(x.published_at || x.created_at) || null,
    }));
    db.saveReleases(a.id, list, null);
  } catch (e) {
    db.saveReleases(a.id, null, 'GitHub didn’t answer. The Hub will try again later.');
  }
}
const checkAll = () => Promise.all(db.apps().filter(a => a.repo).map(check));

function start() {
  const run = () => checkAll().catch(e => console.error('updates:', e.message));
  setTimeout(run, 5000).unref();
  setInterval(run, EVERY).unref();
}

module.exports = { check, checkAll, start };
