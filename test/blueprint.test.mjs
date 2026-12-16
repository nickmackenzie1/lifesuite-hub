// Blueprint: the admin makes a room; the starter downloads, unpacks with plain tar, has every value filled in,
// and its own tests pass. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-bp-'));
for (const k of ['CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'OIDC_ISSUER', 'GITHUB_TOKEN']) delete process.env[k];
process.env.HUB_DEV_EMAIL = 'dad@example.com';
const db = require('../server/db.js');
const { handle } = require('../server/app.js');
db.ensureAdmin('dad@example.com');
const hub = http.createServer(handle);
await new Promise(r => hub.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${hub.address().port}`;
test.after(() => hub.close());
const make = form => fetch(`${base}/admin/blueprint/make`, { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });

test('the form is there, with the ports already taken', async () => {
  const page = await (await fetch(`${base}/admin/blueprint`)).text();
  assert.match(page, /Add a room/);
  assert.match(page, /8585/);
});

test('bad input, or a port already in use, gets a plain explanation', async () => {
  let r = await make({ name: 'Pantry', port: '8585', register: '1' });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /already Music’s/);
  r = await make({ name: '<script>', port: '8700' });
  assert.equal(r.status, 400);
  r = await make({ name: 'Pantry', port: '8700', about: 'has a "quote"' });
  assert.equal(r.status, 400);
});

test('making a room adds it to the Hub with a key, and shows the steps filled in', async () => {
  const r = await make({ name: 'Pantry', about: 'What’s in the cupboards.', port: '8700', where: 'box', owner: 'nickmackenzie1', register: '1' });
  assert.equal(r.status, 200);
  const page = await r.text();
  const app = db.app('pantry');
  assert.equal(app.url, 'https://pantry.mackenzie.house');
  const key = /HUB_KEY=([A-Za-z0-9_-]{30,})/.exec(page)[1];
  assert.equal(db.appByToken(key).id, 'pantry', 'the key shown is the room’s real key');
  assert.match(page, /https:\/\/pantry\.mackenzie\.house\/auth\/callback/);
  assert.match(page, /reverse_proxy 192\.168\.4\.25:8700/);
  // later visits show the steps again, but never the key
  const again = await (await fetch(`${base}/admin/blueprint/room?id=pantry`)).text();
  assert.doesNotMatch(again, new RegExp(key));
  // the same short name twice is refused
  assert.equal((await make({ name: 'Pantry', port: '8701', register: '1' })).status, 400);
});

test('the starter unpacks, has no blanks left, keeps secrets out, and its own tests pass', async () => {
  const r = await fetch(`${base}/admin/blueprint/download?id=pantry`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /pantry\.tar\.gz/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-out-'));
  fs.writeFileSync(path.join(dir, 'pantry.tar.gz'), Buffer.from(await r.arrayBuffer()));
  execFileSync('tar', ['-xzf', 'pantry.tar.gz'], { cwd: dir });
  const room = path.join(dir, 'pantry');
  const files = execFileSync('find', ['.', '-type', 'f'], { cwd: room }).toString().trim().split('\n').sort();
  for (const want of ['./server.js', './server/oidc.js', './server/hub.js', './server/ai.js', './server/notify.js', './design/tokens.css',
    './.github/workflows/test.yml', './docker-compose.yml', './Dockerfile', './deploy.sh', './CLAUDE.md', './.env.example', './.gitignore', './test/room.test.mjs']) {
    assert.ok(files.includes(want), `starter has ${want}`);
  }
  assert.ok(!files.includes('./.env'), 'no .env in the starter');
  for (const f of files) {
    const text = fs.readFileSync(path.join(room, f), 'utf8');
    const left = text.match(/__(?!Host-)[A-Z_]+__/g);
    assert.equal(left, null, `${f} still has ${left}`);
  }
  assert.ok(fs.statSync(path.join(room, 'deploy.sh')).mode & 0o100, 'deploy.sh is executable');
  assert.match(fs.readFileSync(path.join(room, 'docker-compose.yml'), 'utf8'), /ghcr\.io\/nickmackenzie1\/pantry:stable/);
  assert.match(fs.readFileSync(path.join(room, 'public/index.html'), 'utf8'), /What’s in the cupboards\./);
  const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', 'test/room.test.mjs'], { cwd: room, env: { PATH: process.env.PATH } }).toString();
  assert.match(out, /# fail 0/);
  assert.match(out, /# pass 4/);
});
