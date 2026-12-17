'use strict';
/* Add a room, all the way: after Blueprint makes the starter, the Hub does the rest itself, in the background, and the
   page shows each step as it goes.
     1. GitHub: makes the private repo and pushes the starter (GITHUB_TOKEN, a shared key).
     2. Pocket ID: makes the OIDC client with its callback, and a secret (POCKET_ID_API_KEY, a shared key).
     3. Caddy: adds the address to the running Caddy on the TV box through its admin API, and puts it back whenever
        Caddy restarts without it (checked every few minutes).
     4. Waits for GitHub to test the starter and publish its image.
     5. Arcane: makes the project with its compose file and .env, and starts it (ARCANE_API_KEY, a shared key).
   Secrets (the client secret, the room key) go straight into the room's .env in Arcane; the Hub never stores them.
   Every step can run again safely, so "Try again" picks up where it stopped. */
const db = require('./db');
const C = require('./config');
const bp = require('./blueprint');

const BOX = '192.168.4.25';
// where the Hub finds Caddy's admin API and Arcane, and the Hub's address as rooms reach it. The defaults suit a Hub on
// the NAS; a Hub on the box sets them in its .env (CADDY_ADMIN_URL=http://caddy:2019 over the shared `house` network,
// ARCANE_URL=http://host.containers.internal:3552, ROOM_HUB_URL=http://host.containers.internal:8686).
const DEF = {
  caddy: String(process.env.CADDY_ADMIN_URL || `http://${BOX}:2019`).replace(/\/+$/, ''),
  arcane: String(process.env.ARCANE_URL || `http://${BOX}:3552`).replace(/\/+$/, ''),
  hub: String(process.env.ROOM_HUB_URL || 'http://192.168.4.21:8686').replace(/\/+$/, ''),
};
const conn = () => ({
  github: C.GITHUB_API,
  githubToken: db.keyValue('GITHUB_TOKEN') || C.GITHUB_TOKEN,
  pocket: (db.setting('build.pocket', '') || C.OIDC_ISSUER || 'https://id.mackenzie.house').replace(/\/+$/, ''),
  pocketKey: db.keyValue('POCKET_ID_API_KEY'),
  caddy: db.setting('build.caddy', DEF.caddy).replace(/\/+$/, ''),
  arcane: db.setting('build.arcane', DEF.arcane).replace(/\/+$/, ''),
  arcaneKey: db.keyValue('ARCANE_API_KEY'),
  arcaneEnv: db.setting('build.arcane_env', '0'),
});

class StepError extends Error {}
async function call(url, { method = 'GET', headers = {}, body, form, timeout = 20000, ok = [] } = {}) {
  const init = { method, headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeout) };
  if (form) init.body = form;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  let r;
  try { r = await fetch(url, init); } catch (e) { throw new StepError(`couldn’t reach ${new URL(url).host} (${e.cause && e.cause.code || e.message})`); }
  const text = await r.text();
  let j = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = null; }
  if (!r.ok && !ok.includes(r.status)) {
    const msg = j && (j.message || j.error || (j.errors && j.errors[0] && (j.errors[0].message || j.errors[0].detail)) || j.detail || j.title);
    const e = new StepError(`${new URL(url).host} said ${r.status}${msg ? `: ${String(msg).slice(0, 200)}` : ''}`);
    e.status = r.status;
    throw e;
  }
  return { status: r.status, json: j, text };
}
const unwrap = j => (j && j.data && typeof j.data === 'object' && !Array.isArray(j.data) ? j.data : j);

/* ---- 1. GitHub ---- */
const gh = (c, p, opts = {}) => call(c.github + p, { ...opts, headers: { Authorization: `Bearer ${c.githubToken}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) } });

async function github(o, c, note) {
  if (!c.githubToken) throw new StepError('save a GitHub token as the shared key GITHUB_TOKEN (it needs repo and workflow access)');
  const repo = `${o.owner}/${o.id}`;
  const have = await gh(c, `/repos/${repo}`, { ok: [404] });
  if (have.status === 200) {
    const commits = await gh(c, `/repos/${repo}/commits?per_page=5`, { ok: [409] });
    const started = commits.status === 200 && (commits.json || []).some(x => /starts$/.test((x.commit && x.commit.message) || '') || /made by the Hub/i.test((x.commit && x.commit.message) || ''));
    if (started) { note(`${repo} is already there with the starter`); return { repo, sha: commits.json[0].sha }; }
  } else {
    const me = (await gh(c, '/user')).json;
    const where = me && me.login && me.login.toLowerCase() === o.owner.toLowerCase() ? '/user/repos' : `/orgs/${o.owner}/repos`;
    await gh(c, where, { method: 'POST', body: { name: o.id, private: true, auto_init: true, description: o.about } });
    note(`made ${repo}`);
  }
  // the first commit (GitHub's README) may take a moment to appear
  let base = null;
  for (let i = 0; i < 15 && !base; i++) {
    const r = await gh(c, `/repos/${repo}/git/ref/heads/main`, { ok: [404, 409] });
    if (r.status === 200) base = r.json.object.sha; else await new Promise(res => setTimeout(res, 1000));
  }
  if (!base) throw new StepError(`${repo} has no main branch yet; try again in a minute`);
  const files = bp.render(o);
  const tree = await gh(c, `/repos/${repo}/git/trees`, { method: 'POST', timeout: 60000,
    body: { tree: files.map(f => ({ path: f.path, mode: f.mode & 0o100 ? '100755' : '100644', type: 'blob', content: f.data.toString('utf8') })) } });
  const commit = await gh(c, `/repos/${repo}/git/commits`, { method: 'POST', body: { message: `${o.name} starts (made by the Hub's Add a room)`, tree: tree.json.sha, parents: [base] } });
  await gh(c, `/repos/${repo}/git/refs/heads/main`, { method: 'PATCH', body: { sha: commit.json.sha, force: true } });
  note(`pushed the starter (${files.length} files)`);
  return { repo, sha: commit.json.sha };
}

/* ---- 2. Pocket ID ---- */
const pid = (c, p, opts = {}) => call(c.pocket + p, { ...opts, headers: { 'X-API-Key': c.pocketKey, ...(opts.headers || {}) } });

async function pocket(o, c, note) {
  if (!c.pocketKey) throw new StepError('save a Pocket ID API key as the shared key POCKET_ID_API_KEY (Pocket ID → Settings → Admin → API keys, allowed to manage clients)');
  const callback = `https://${o.host}/auth/callback`;
  const list = await pid(c, `/api/admin/clients?search=${encodeURIComponent(o.name)}&pagination%5Blimit%5D=100`);
  const items = (list.json && (list.json.data || list.json.items)) || (Array.isArray(list.json) ? list.json : []);
  let client = items.find(x => x.name === o.name && (x.callbackURLs || []).includes(callback));
  let secret = null;
  if (client) note(`the client ${o.name} is already there`);
  else {
    const r = await pid(c, '/api/admin/clients', { method: 'POST', body: {
      name: o.name, notes: `${o.about} Made by the Hub's Add a room.`, callbackURLs: [callback], logoutCallbackURLs: [],
      isPublic: false, pkceEnabled: true, launchURL: `https://${o.host}`,
    } });
    client = unwrap(r.json);
    secret = client.createdSecret && client.createdSecret.secret;
    note(`made the client ${o.name}`);
  }
  if (!secret) {
    const s = await pid(c, `/api/admin/clients/${encodeURIComponent(client.id)}/secrets`, { method: 'POST', body: {} });
    secret = unwrap(s.json).secret;
    note('made a fresh secret for it');
  }
  if (!client.id || !secret) throw new StepError('Pocket ID answered without a client ID or secret');
  return { clientId: client.id, secret };
}

/* ---- 3. Caddy ---- */
const routeId = id => `house-room-${id}`;
async function caddyFind(c, timeout = 20000) {
  const servers = (await call(`${c.caddy}/config/apps/http/servers`, { timeout })).json || {};
  for (const [name, srv] of Object.entries(servers)) {
    for (let ri = 0; ri < (srv.routes || []).length; ri++) {
      const route = srv.routes[ri];
      const hosts = (route.match || []).flatMap(m => m.host || []);
      if (!hosts.some(h => h === '*.mackenzie.house')) continue;
      const hi = (route.handle || []).findIndex(h => h.handler === 'subroute');
      if (hi >= 0) return `${c.caddy}/config/apps/http/servers/${encodeURIComponent(name)}/routes/${ri}/handle/${hi}/routes`;
    }
  }
  throw new StepError('Caddy has no *.mackenzie.house block to add to');
}
async function caddy(o, c, note) {
  const has = await call(`${c.caddy}/id/${routeId(o.id)}`, { ok: [404, 500] });
  // Caddy runs in a rootless container on the box: the box itself is host.containers.internal from there
  const want = `${o.where === 'nas' ? '192.168.4.21' : 'host.containers.internal'}:${o.port}`;
  if (has.status === 200 && JSON.stringify(has.json).includes(want)) { note(`${o.host} is already in Caddy`); return; }
  if (has.status === 200) await call(`${c.caddy}/id/${routeId(o.id)}`, { method: 'DELETE' });
  const at = await caddyFind(c);
  await call(`${at}/0`, { method: 'PUT', body: {
    '@id': routeId(o.id),
    match: [{ host: [o.host] }],
    handle: [{ handler: 'subroute', routes: [{ handle: [{ handler: 'reverse_proxy', upstreams: [{ dial: want }] }] }] }],
    terminal: true,
  } });
  note(`${o.host} → ${want}`);
}
// Caddy forgets API changes when it restarts from its Caddyfile, so the Hub puts the rooms' addresses back
async function caddyKeep() {
  const c = conn();
  for (const o of bp.listMade()) {
    if (job(o.id).steps.caddy !== 'done') continue;
    try { await caddy(o, c, () => {}); } catch { /* Caddy away: next time */ }
  }
}

/* ---- 4. the image ---- */
async function image(o, c, note, sha) {
  const repo = `${o.owner}/${o.id}`;
  const until = Date.now() + 25 * 60e3;
  let said = '';
  while (Date.now() < until) {
    const r = await gh(c, `/repos/${repo}/actions/runs?head_sha=${sha}&per_page=5`);
    const run = ((r.json && r.json.workflow_runs) || [])[0];
    const now = run ? `${run.status}${run.conclusion ? ' · ' + run.conclusion : ''}` : 'not started yet';
    if (now !== said) { note(`GitHub: ${now.replace('_', ' ')}`); said = now; }
    if (run && run.status === 'completed') {
      if (run.conclusion === 'success') return;
      throw new StepError(`GitHub’s tests didn’t pass: ${run.html_url}`);
    }
    await new Promise(res => setTimeout(res, module.exports.POLL_MS));
  }
  throw new StepError('GitHub took more than 25 minutes; try again once it’s finished');
}

/* ---- 5. Arcane ---- */
const arc = (c, p, opts = {}) => call(c.arcane + '/api' + p, { timeout: 120000, ...opts, headers: { 'X-API-Key': c.arcaneKey, ...(opts.headers || {}) } });

function composeFor(o) {
  return [
    `# ${o.name}, made by the Hub's Add a room. Arcane keeps the image up to date.`,
    'services:',
    `  ${o.id}:`,
    `    image: ghcr.io/${o.owner.toLowerCase()}/${o.id}:stable`,
    `    container_name: ${o.id}`,
    '    restart: unless-stopped',
    '    env_file: .env',
    '    # rootless Podman on the box: root in the container is the box user, so the data volume is writable',
    '    user: "0:0"',
    '    ports:',
    `      - "${o.port}:${o.port}"`,
    '    volumes:',
    '      - data:/data',
    '    extra_hosts:',
    // on the box, a container can't reach the box at its own address (rootless Podman); host-gateway is the way back
    '      - "id.mackenzie.house:host-gateway"',
    'volumes:',
    '  data:',
    '',
  ].join('\n');
}
function envFor(o, pocketOut, key) {
  return [
    'TZ=America/Toronto', 'OIDC_ISSUER=https://id.mackenzie.house', `OIDC_CLIENT_ID=${pocketOut.clientId}`, `OIDC_CLIENT_SECRET=${pocketOut.secret}`,
    `APP_URL=https://${o.host}`, `HUB_URL=${DEF.hub}`, `HUB_KEY=${key}`, 'OLLAMA_URL=http://host.containers.internal:11434', '',
  ].join('\n');
}

async function arcane(o, c, note, pocketOut, key) {
  if (!c.arcaneKey) throw new StepError('save an Arcane API key as the shared key ARCANE_API_KEY (Arcane → Settings → API keys)');
  const env = c.arcaneEnv;
  const compose = composeFor(o), envContent = envFor(o, pocketOut, key);
  // Arcane 3 (/agents, multipart) first; Arcane 2 (/environments, JSON) if that isn't there
  let id = null, v3 = true;
  const form = new FormData();
  form.append('project', JSON.stringify({ name: o.id, composeContent: compose, envContent }));
  form.append('manifest', JSON.stringify({ fileChanges: [] }));
  let r = await arc(c, `/agents/${env}/projects`, { method: 'POST', form, ok: [404, 405, 409] });
  if (r.status === 404 || r.status === 405) {
    v3 = false;
    r = await arc(c, `/environments/${env}/projects`, { method: 'POST', body: { name: o.id, composeContent: compose, envContent }, ok: [409] });
  }
  if (r.status === 409) throw new StepError(`Arcane already has a project called ${o.id}: remove it there, then try again`);
  id = unwrap(r.json) && unwrap(r.json).id;
  if (!id) throw new StepError('Arcane made the project but didn’t say its ID');
  note(`made the project ${o.id}`);
  if (v3) await arc(c, `/agents/${env}/projects/${encodeURIComponent(id)}/deploy?action=up`, { method: 'POST', body: { pullPolicy: 'always' }, timeout: 600000 });
  else await arc(c, `/environments/${env}/projects/${encodeURIComponent(id)}/up`, { method: 'POST', timeout: 600000 });
  note('started it');
}

/* ---- the job ---- */
const STEPS = [
  ['github', 'GitHub repo and starter'],
  ['pocket', 'Pocket ID client'],
  ['caddy', 'Caddy address'],
  ['image', 'Tests and image on GitHub'],
  ['arcane', 'Running in Arcane'],
  ['open', 'Open it'],
];
const running = new Set();
function job(id) {
  let j = {};
  try { j = JSON.parse(db.setting(`build.job.${id}`, '{}')); } catch { j = {}; }
  return { steps: j.steps || {}, notes: j.notes || {}, at: j.at || 0, running: running.has(id) };
}
function save(id, j) { db.setSetting(`build.job.${id}`, JSON.stringify({ steps: j.steps, notes: j.notes, at: Date.now() })); }

async function run(id) {
  if (running.has(id)) return;
  const o = bp.made(id);
  if (!o) throw new db.HubError('No such room.', 404);
  running.add(id);
  const j = job(id);
  const c = conn();
  const step = async (name, fn) => {
    j.steps[name] = 'doing'; j.notes[name] = []; save(id, j);
    const note = t => { j.notes[name].push(String(t).slice(0, 300)); save(id, j); };
    try { const out = await fn(note); j.steps[name] = 'done'; save(id, j); return out; } catch (e) {
      j.steps[name] = 'stuck'; note(e instanceof StepError ? e.message : `something went wrong (${e.message})`); save(id, j);
      throw e;
    }
  };
  try {
    for (const [n] of STEPS) if (j.steps[n] !== 'done') { j.steps[n] = 'waiting'; j.notes[n] = []; }
    save(id, j);
    const g = await step('github', note => github(o, c, note));
    const p = await step('pocket', note => pocket(o, c, note));
    await step('caddy', note => caddy(o, c, note));
    await step('image', note => image(o, c, note, g.sha));
    if (o.where === 'box') {
      // a fresh room key each run, so the one in Arcane's .env is the one that works
      const key = db.app(o.id) ? db.newAppToken(o.id).token : db.addApp({ id: o.id, name: o.name, url: `https://${o.host}`, kind: 'built', about: o.about }).token;
      await step('arcane', note => arcane(o, c, note, p, key));
    } else {
      j.steps.arcane = 'done';
      j.notes.arcane = [`On the NAS: git clone https://github.com/${o.owner}/${o.id}.git /volume1/docker/${o.id}, add its .env, then sh deploy.sh --force (the Hub can’t start things on the NAS).`];
      save(id, j);
    }
    j.steps.open = 'done'; j.notes.open = [`https://${o.host}`]; save(id, j);
  } catch { /* the stuck step says why */ } finally { running.delete(id); }
}

// what's connected, for the page
async function connections() {
  const c = conn();
  const probe = async fn => { try { await fn(); return 'ok'; } catch (e) { return e.message; } };
  const [github, pocket, caddy, arcane] = await Promise.all([
    c.githubToken ? probe(() => gh(c, '/user', { timeout: 6000 })) : 'no GITHUB_TOKEN shared key yet',
    c.pocketKey ? probe(() => pid(c, '/api/admin/clients?pagination%5Blimit%5D=1', { timeout: 6000 })) : 'no POCKET_ID_API_KEY shared key yet',
    probe(() => caddyFind(c, 6000)),
    c.arcaneKey ? probe(async () => { const r = await arc(c, `/agents/${c.arcaneEnv}/projects`, { ok: [404], timeout: 6000 }); if (r.status === 404) await arc(c, `/environments/${c.arcaneEnv}/projects`, { timeout: 6000 }); }) : 'no ARCANE_API_KEY shared key yet',
  ]);
  return { github, pocket, caddy, arcane, urls: { pocket: c.pocket, caddy: c.caddy, arcane: c.arcane, arcaneEnv: c.arcaneEnv } };
}
function saveConnections(f) {
  const u = v => String(v || '').trim().replace(/\/+$/, '');
  for (const [k, def] of [['pocket', C.OIDC_ISSUER || 'https://id.mackenzie.house'], ['caddy', DEF.caddy], ['arcane', DEF.arcane]]) {
    const v = u(f.get(k));
    if (v && !/^https?:\/\/[^\s/]+(:\d+)?$/.test(v)) throw new db.HubError(`That ${k} address doesn’t look right (like http://192.168.4.25:2019).`);
    db.setSetting(`build.${k}`, v === def ? '' : v);
  }
  const env = String(f.get('arcane_env') || '0').trim();
  db.setSetting('build.arcane_env', env === '0' ? '' : env.slice(0, 40));
}

function start() { setInterval(() => caddyKeep().catch(() => {}), 5 * 60e3).unref(); }

module.exports = { DEF, run, job, STEPS, connections, saveConnections, start, composeFor, caddyKeep, POLL_MS: 20000 };
