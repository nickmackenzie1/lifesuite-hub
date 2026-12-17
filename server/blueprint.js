'use strict';
/* Blueprint: a new room in ten minutes. The admin fills in a name, an address and a port; the Hub hands back a
   starter repo (server/blueprint-files, filled in) as a .tar.gz, adds the room to its list with a key, and shows the
   Pocket ID, Caddy and .env steps with the values filled in. Every room starts with the same sign-in, Hub client,
   Switchboard client, ntfy, look, CI image, compose file and deploy script. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const db = require('./db');

const FILES = path.join(__dirname, 'blueprint-files');
const TOKENS = path.join(__dirname, '..', 'design', 'tokens.css');
const BOX = '192.168.4.25', NAS = '192.168.4.21';
// ports already taken on the box and the NAS (the House as of 2026-12-15)
const TAKEN = new Map(Object.entries({
  1411: 'Pocket ID', 2283: 'Immich', 3000: 'Open WebUI', 3002: 'AdGuard', 3100: 'HomeBox', 3552: 'Arcane', 4533: 'Navidrome',
  5030: 'slskd', 8010: 'Paperless', 8053: 'AdGuard', 8443: 'Desk', 8484: 'Desk', 8545: 'Music', 8585: 'Music', 8686: 'the Hub',
  8888: 'SearXNG', 11434: 'Ollama', 13378: 'Audiobookshelf', 51820: 'WireGuard', 51821: 'WireGuard', 80: 'Caddy', 443: 'Caddy', 53: 'AdGuard',
}).map(([k, v]) => [+k, v]));

function check(f) {
  const name = String(f.name || '').trim();
  if (!/^[A-Za-z][A-Za-z0-9 -]{0,39}$/.test(name)) throw new db.HubError('The name is letters, numbers, spaces and dashes, like “Pantry”.');
  const id = String(f.id || name).trim().toLowerCase().replace(/\s+/g, '-');
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(id)) throw new db.HubError('The short name is lower-case letters, numbers and dashes, like “pantry”.');
  const about = String(f.about || '').trim();
  if (about.length > 140 || /[<>"`\\$]/.test(about)) throw new db.HubError('Keep the one line under 140 characters, without < > " ` \\ or $.');
  const sub = String(f.sub || id).trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(sub)) throw new db.HubError('The address is one word before .mackenzie.house, like “pantry”.');
  const port = +f.port;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new db.HubError('Pick a port between 1024 and 65535, like 8700.');
  if (TAKEN.has(port)) throw new db.HubError(`Port ${port} is already ${TAKEN.get(port)}’s. Try another, like 8700.`);
  const where = f.where === 'nas' ? 'nas' : 'box';
  const owner = String(f.owner || 'nickmackenzie1').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner)) throw new db.HubError('That doesn’t look like a GitHub account name.');
  return { name, id, about: about || `${name}, a room in the House.`, sub, host: `${sub}.mackenzie.house`, port, where, owner, made: new Date().toISOString().slice(0, 10) };
}

// as Caddy (a rootless container on the box) reaches it: the box itself is host.containers.internal from there
const target = o => `${o.where === 'nas' ? NAS : 'host.containers.internal'}:${o.port}`;

function values(o) {
  const box = o.where === 'box';
  return {
    __NAME__: o.name, __UPPER__: o.name.toUpperCase(), __ID__: o.id, __PORT__: String(o.port), __HOST__: o.host,
    __ABOUT__: o.about, __OWNER__: o.owner, __DATE__: o.made, __INITIAL__: o.name[0].toUpperCase(), __TARGET__: target(o),
    __WHERE_NAME__: box ? 'the TV box (Arcane)' : 'the NAS',
    // how a container reaches the box: from the box itself (rootless Podman) only through host-gateway
    __BOX_FROM_CONTAINER__: box ? 'host-gateway' : BOX,
    __OLLAMA__: box ? 'http://host.containers.internal:11434' : `http://${BOX}:11434`,
    __COMPOSE_NOTE__: box ? 'Paste into a new Arcane project; Arcane keeps the image up to date.' : 'deploy.sh builds it from git and follows the Hub’s Updates page.',
    __BUILD_LINE__: box ? '' : '    build: .\n',
    __SELINUX__: box ? '    # the box is Fedora Atomic with SELinux: let the container use the bind-mounted folder\n    security_opt:\n      - label=disable' : '',
    __DEPLOY_LINE__: box ? 'Arcane on the TV box pulls that image.' : 'The NAS follows it with `deploy.sh` (Task Scheduler, every 5 minutes).',
    __RUN_STEP__: box
      ? `in Arcane, a new project \`${o.id}\` with this folder's \`docker-compose.yml\` and a \`.env\` made from \`.env.example\`.`
      : `on the NAS, \`git clone\` the repo to \`/volume1/docker/${o.id}\`, make \`.env\` from \`.env.example\`, run \`sh deploy.sh --force\`, and add the Task Scheduler job.`,
  };
}

function fill(text, v) {
  let s = text;
  for (const [k, val] of Object.entries(v)) s = s.split(k).join(val);
  return s;
}

function walk(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel));
    else out.push(rel);
  }
  return out;
}

// every file of the new room: [{ path, data: Buffer, mode }]
function render(o) {
  const v = values(o);
  const files = walk(FILES).map(rel => ({
    path: rel, mode: rel.endsWith('.sh') ? 0o755 : 0o644,
    data: Buffer.from(fill(fs.readFileSync(path.join(FILES, rel), 'utf8'), v)),
  }));
  files.push({ path: 'design/tokens.css', mode: 0o644, data: fs.readFileSync(TOKENS) });
  return files;
}

/* a plain ustar archive, gzipped: Windows 10 and later open it with `tar -xzf` */
function tarGz(root, files) {
  const blocks = [];
  const mtime = Math.floor(Date.now() / 1000);
  const put = (buf, off, str, len) => buf.write(str, off, Math.min(Buffer.byteLength(str), len), 'utf8');
  const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  const dirs = new Set();
  const entry = (name, data, mode, dir) => {
    const h = Buffer.alloc(512);
    if (Buffer.byteLength(name) > 100) throw new Error(`path too long for the archive: ${name}`);
    put(h, 0, name, 100);
    put(h, 100, oct(mode, 8), 8); put(h, 108, oct(1000, 8), 8); put(h, 116, oct(1000, 8), 8);
    put(h, 124, oct(dir ? 0 : data.length, 12), 12); put(h, 136, oct(mtime, 12), 12);
    h.fill(' ', 148, 156);
    put(h, 156, dir ? '5' : '0', 1);
    put(h, 257, 'ustar\0', 6); put(h, 263, '00', 2);
    put(h, 265, 'house', 32); put(h, 297, 'house', 32);
    let sum = 0; for (const b of h) sum += b;
    put(h, 148, sum.toString(8).padStart(6, '0') + '\0 ', 8);
    blocks.push(h);
    if (!dir) { blocks.push(data); const pad = (512 - (data.length % 512)) % 512; if (pad) blocks.push(Buffer.alloc(pad)); }
  };
  entry(`${root}/`, null, 0o755, true);
  for (const f of files) {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = `${root}/${parts.slice(0, i).join('/')}/`;
      if (!dirs.has(d)) { dirs.add(d); entry(d, null, 0o755, true); }
    }
    entry(`${root}/${f.path}`, f.data, f.mode, false);
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks), { level: 9 });
}

/* what the admin page shows afterwards, values filled in */
function steps(o, key) {
  const box = o.where === 'box';
  return {
    repo: `https://github.com/new?name=${encodeURIComponent(o.id)}&owner=${encodeURIComponent(o.owner)}&visibility=private`,
    git: [`tar -xzf ${o.id}.tar.gz`, `cd ${o.id}`, 'git init -b main', 'git add -A', `git commit -m "${o.name} starts"`,
      `git remote add origin https://github.com/${o.owner}/${o.id}.git`, 'git push -u origin main'].join('\n'),
    pocket: { name: o.name, callback: `https://${o.host}/auth/callback` },
    caddy: `@${o.id} host ${o.host}\nhandle @${o.id} {\n    reverse_proxy ${target(o)}\n}`,
    env: [
      'TZ=America/Toronto',
      'OIDC_ISSUER=https://id.mackenzie.house', 'OIDC_CLIENT_ID=paste-from-pocket-id', 'OIDC_CLIENT_SECRET=paste-from-pocket-id',
      `APP_URL=https://${o.host}`,
      `HUB_URL=${String(process.env.ROOM_HUB_URL || `http://${NAS}:8686`).replace(/\/+$/, '')}`, `HUB_KEY=${key || 'make one on Family & keys (New key)'}`,
      `OLLAMA_URL=${o.where === 'box' ? 'http://host.containers.internal:11434' : `http://${BOX}:11434`}`,
    ].join('\n'),
    run: box
      ? `In Arcane: Projects → New, name it ${o.id}, paste the docker-compose.yml from the starter, and paste the lines above as its .env. Deploy.`
      : `On the NAS: git clone https://github.com/${o.owner}/${o.id}.git /volume1/docker/${o.id}, put the lines above in its .env, run sh deploy.sh --force, then add a Task Scheduler job (root, every 5 minutes): cd /volume1/docker/${o.id} && sh deploy.sh`,
    url: `https://${o.host}`,
  };
}

/* the blueprints made so far, kept as settings so the download link still works later (no secrets in them) */
function saveMade(o) { db.setSetting(`blueprint.${o.id}`, JSON.stringify(o)); }
function made(id) { try { return JSON.parse(db.setting(`blueprint.${id}`, '')) || null; } catch { return null; } }
const listMade = () => db.settingsLike('blueprint.').map(r => { try { return JSON.parse(r.v); } catch { return null; } }).filter(Boolean);

module.exports = { check, render, tarGz, steps, saveMade, made, listMade, TAKEN };
