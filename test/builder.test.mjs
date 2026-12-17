// Add a room, all the way: fake GitHub, Pocket ID, Caddy and Arcane; the real Hub makes the repo, the client, the
// address and the running project, and keeps no secrets. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const body = async req => { let b = ''; for await (const c of req) b += c; return b; };
const out = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };

// fake GitHub
const gh = { repos: new Set(), tree: null, runsAsked: 0, auth: [] };
const github = http.createServer(async (req, res) => {
  gh.auth.push(req.headers.authorization);
  const u = new URL(req.url, 'http://x');
  const b = await body(req);
  if (u.pathname === '/user') return out(res, 200, { login: 'nickmackenzie1' });
  const m = /^\/repos\/nickmackenzie1\/([^/]+)(.*)$/.exec(u.pathname);
  if (req.method === 'POST' && u.pathname === '/user/repos') { gh.repos.add(JSON.parse(b).name); return out(res, 201, { name: JSON.parse(b).name }); }
  if (!m || !gh.repos.has(m[1])) return out(res, 404, { message: 'Not Found' });
  const rest = m[2];
  if (rest === '') return out(res, 200, { name: m[1] });
  if (rest === '/git/ref/heads/main') return out(res, 200, { object: { sha: 'readme' } });
  if (rest === '/git/trees') { gh.tree = JSON.parse(b).tree; return out(res, 201, { sha: 'tree1' }); }
  if (rest === '/git/commits') { const j = JSON.parse(b); assert.deepEqual(j.parents, ['readme']); return out(res, 201, { sha: `c-${m[1]}` }); }
  if (rest === '/git/refs/heads/main') return out(res, 200, {});
  if (rest === '/commits') return out(res, 200, [{ sha: `c-${m[1]}`, commit: { message: 'Pantry starts (made by the Hub\'s Add a room)' } }]);
  if (rest === '/actions/runs') { gh.runsAsked++; return out(res, 200, { workflow_runs: gh.runsAsked < 3 ? [{ status: 'in_progress' }] : [{ status: 'completed', conclusion: 'success' }] }); }
  return out(res, 404, {});
});

// fake Pocket ID
const pid = { clients: [], keys: [] };
const pocket = http.createServer(async (req, res) => {
  pid.keys.push(req.headers['x-api-key']);
  if (req.headers['x-api-key'] !== 'pid-key') return out(res, 401, { error: 'no' });
  const u = new URL(req.url, 'http://x');
  const b = await body(req);
  if (req.method === 'GET' && u.pathname === '/api/admin/clients') return out(res, 200, { data: pid.clients, pagination: {} });
  if (req.method === 'POST' && u.pathname === '/api/admin/clients') { const c = { id: `cid-${pid.clients.length + 1}`, ...JSON.parse(b) }; pid.clients.push(c); return out(res, 201, c); }
  if (req.method === 'POST' && /\/secrets$/.test(u.pathname)) return out(res, 201, { id: 's1', secret: 'the-client-secret-123' });
  return out(res, 404, {});
});

// fake Caddy admin API: one wildcard block with a subroute
const caddyState = { routes: [{ match: [{ host: ['photos.mackenzie.house'] }], handle: [{ handler: 'reverse_proxy' }] }] };
const caddy = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const b = await body(req);
  if (req.method === 'GET' && u.pathname === '/config/apps/http/servers') return out(res, 200, { srv0: { routes: [{ match: [{ host: ['*.mackenzie.house'] }], handle: [{ handler: 'subroute', routes: caddyState.routes }] }] } });
  const id = /^\/id\/(.+)$/.exec(u.pathname);
  if (id) {
    const i = caddyState.routes.findIndex(r => r['@id'] === id[1]);
    if (req.method === 'GET') return i < 0 ? out(res, 404, { error: 'unknown object ID' }) : out(res, 200, caddyState.routes[i]);
    if (req.method === 'DELETE') { caddyState.routes.splice(i, 1); return out(res, 200); }
  }
  if (req.method === 'PUT' && u.pathname === '/config/apps/http/servers/srv0/routes/0/handle/0/routes/0') { caddyState.routes.unshift(JSON.parse(b)); return out(res, 200); }
  return out(res, 404, { error: 'not found' });
});

// fake Arcane 3
const arc = { projects: [], deployed: [], v2: false };
const arcane = http.createServer(async (req, res) => {
  if (req.headers['x-api-key'] !== 'arc-key') return out(res, 401, {});
  const u = new URL(req.url, 'http://x');
  const raw = await body(req);
  if (!arc.v2 && req.method === 'POST' && u.pathname === '/api/agents/0/projects') {
    const fd = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: raw }).formData();
    const p = JSON.parse(fd.get('project'));
    assert.deepEqual(JSON.parse(fd.get('manifest')), { fileChanges: [] });
    arc.projects.push(p);
    return out(res, 201, { success: true, data: { id: `p-${p.name}`, name: p.name } });
  }
  if (arc.v2 && req.method === 'POST' && u.pathname === '/api/environments/0/projects') { const p = JSON.parse(raw); arc.projects.push(p); return out(res, 201, { success: true, data: { id: `p-${p.name}` } }); }
  if (!arc.v2 && req.method === 'POST' && /^\/api\/agents\/0\/projects\/[^/]+\/deploy$/.test(u.pathname) && u.searchParams.get('action') === 'up') { arc.deployed.push(u.pathname); return out(res, 200, {}); }
  if (arc.v2 && req.method === 'POST' && /^\/api\/environments\/0\/projects\/[^/]+\/up$/.test(u.pathname)) { arc.deployed.push(u.pathname); return out(res, 200, {}); }
  if (req.method === 'GET' && /projects$/.test(u.pathname)) return out(res, 200, { data: [] });
  return out(res, 404, {});
});

const [GH, PID, CADDY, ARC] = await Promise.all([listen(github), listen(pocket), listen(caddy), listen(arcane)]);
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-build-'));
for (const k of ['CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'OIDC_ISSUER', 'GITHUB_TOKEN']) delete process.env[k];
process.env.HUB_DEV_EMAIL = 'dad@example.com';
process.env.GITHUB_API = GH;

const db = require('../server/db.js');
const builder = require('../server/builder.js');
builder.POLL_MS = 10;
const { handle } = require('../server/app.js');
db.ensureAdmin('dad@example.com');
const hub = http.createServer(handle);
const base = await listen(hub);
test.after(() => { for (const s of [hub, github, pocket, caddy, arcane]) s.close(); });
const post = (p, form) => fetch(`${base}${p}`, { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
async function until(id, want) {
  for (let i = 0; i < 200; i++) {
    const j = builder.job(id);
    if (!j.running && Object.keys(j.steps).length) return j;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error(`job ${id} never finished`);
}

test('the page shows what’s connected; addresses can be changed', async () => {
  await post('/admin/blueprint/connections', { pocket: PID, caddy: CADDY, arcane: ARC, arcane_env: '0' });
  let page = await (await fetch(`${base}/admin/blueprint`)).text();
  assert.match(page, /no GITHUB_TOKEN shared key yet/);
  db.saveKey({ name: 'GITHUB_TOKEN', value: 'gh-token', note: '', apps: [] });
  db.saveKey({ name: 'POCKET_ID_API_KEY', value: 'pid-key', note: '', apps: [] });
  db.saveKey({ name: 'ARCANE_API_KEY', value: 'arc-key', note: '', apps: [] });
  page = await (await fetch(`${base}/admin/blueprint`)).text();
  assert.equal((page.match(/CONNECTED/g) || []).length, 4, page.match(/NOT YET[\s\S]{0,200}/g)?.join('\n'));
});

test('one form: repo, client, address, image, running in Arcane; secrets only in the room’s .env', async () => {
  const r = await post('/admin/blueprint/make', { name: 'Pantry', about: 'What’s in the cupboards.', port: '8700', where: 'box', owner: 'nickmackenzie1' });
  assert.equal(r.status, 303);
  const j = await until('pantry');
  assert.deepEqual(j.steps, { github: 'done', pocket: 'done', caddy: 'done', image: 'done', arcane: 'done', open: 'done' }, JSON.stringify(j.notes));
  // GitHub got the starter, with deploy.sh executable and the workflow in it
  const paths = gh.tree.map(t => t.path);
  assert.ok(paths.includes('.github/workflows/test.yml'));
  assert.equal(gh.tree.find(t => t.path === 'deploy.sh').mode, '100755');
  assert.ok(gh.auth.every(a => a === 'Bearer gh-token'));
  // Pocket ID: a confidential client with PKCE and the right callback
  const c = pid.clients[0];
  assert.deepEqual(c.callbackURLs, ['https://pantry.mackenzie.house/auth/callback']);
  assert.equal(c.isPublic, false);
  assert.equal(c.pkceEnabled, true);
  // Caddy: the new address first in the wildcard block, pointing at the box
  assert.equal(caddyState.routes[0]['@id'], 'house-room-pantry');
  assert.equal(caddyState.routes[0].handle[0].routes[0].handle[0].upstreams[0].dial, 'host.containers.internal:8700');
  // Arcane: the project, with the secret and a working room key in its .env, then started
  const p = arc.projects[0];
  assert.equal(p.name, 'pantry');
  assert.match(p.composeContent, /ghcr\.io\/nickmackenzie1\/pantry:stable/);
  assert.match(p.composeContent, /id\.mackenzie\.house:host-gateway/);
  assert.match(p.envContent, /OIDC_CLIENT_ID=cid-1/);
  assert.match(p.envContent, /OIDC_CLIENT_SECRET=the-client-secret-123/);
  const key = /HUB_KEY=(\S+)/.exec(p.envContent)[1];
  assert.equal(db.appByToken(key).id, 'pantry');
  assert.deepEqual(arc.deployed, ['/api/agents/0/projects/p-pantry/deploy']);
  // the Hub keeps no secrets
  const dbBytes = fs.readFileSync(path.join(process.env.DATA_DIR, 'hub.db'));
  assert.equal(dbBytes.includes('the-client-secret-123'), false);
  assert.equal(dbBytes.includes(key), false);
  const page = await (await fetch(`${base}/admin/blueprint/room?id=pantry`)).text();
  assert.match(page, /is up/);
  assert.doesNotMatch(page, /the-client-secret-123/);
});

test('when Caddy restarts and forgets the address, the Hub puts it back', async () => {
  caddyState.routes = caddyState.routes.filter(r => r['@id'] !== 'house-room-pantry');
  await builder.caddyKeep();
  assert.equal(caddyState.routes[0]['@id'], 'house-room-pantry');
  await builder.caddyKeep();
  assert.equal(caddyState.routes.filter(r => r['@id'] === 'house-room-pantry').length, 1, 'never added twice');
});

test('a stop part-way explains itself, and Try again carries on from there (Arcane 2 too)', async () => {
  arc.v2 = true;
  db.saveKey({ name: 'ARCANE_API_KEY', value: 'wrong', note: '', apps: [] });
  await post('/admin/blueprint/make', { name: 'Garage', port: '8710', where: 'box' });
  let j = await until('garage');
  assert.equal(j.steps.github, 'done');
  assert.equal(j.steps.arcane, 'stuck');
  assert.match(j.notes.arcane.join(' '), /401/);
  const reposBefore = gh.repos.size, clientsBefore = pid.clients.length;
  db.saveKey({ name: 'ARCANE_API_KEY', value: 'arc-key', note: '', apps: [] });
  await post('/admin/blueprint/run', { id: 'garage' });
  j = await until('garage');
  assert.equal(j.steps.arcane, 'done', JSON.stringify(j.notes));
  assert.equal(gh.repos.size, reposBefore, 'no second repo');
  assert.equal(pid.clients.length, clientsBefore, 'no second Pocket ID client');
  assert.ok(arc.deployed.includes('/api/environments/0/projects/p-garage/up'));
});
