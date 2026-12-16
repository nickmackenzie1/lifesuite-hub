'use strict';
/* The Hub's pages, drawn on the server. Look and words follow docs/DESIGN.md: symmetry, hairlines, Jost capitals,
   mono labels, one orange accent, calm and dry. No inline styles (the CSP forbids them); everything is in hub.css. */
const fs = require('fs');
const path = require('path');
const C = require('./config');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function version() {
  try { return JSON.parse(fs.readFileSync(path.join(C.PUBLIC_DIR, 'version.json'), 'utf8')).version; } catch { return 'dev'; }
}

const ago = t => {
  if (!t) return 'NOT YET';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 2) return 'JUST NOW';
  if (m < 90) return `${m} MIN AGO`;
  const h = Math.round(m / 60);
  return h < 36 ? `${h} H AGO` : `${Math.round(h / 24)} DAYS AGO`;
};
const roomNo = n => (n == null ? '' : `ROOM ${String(n).padStart(2, '0')}`);

function layout({ title, me, body, nav }) {
  const who = me ? `${esc((me.name || me.email).toUpperCase())}${me.role === 'admin' ? ' · ADMIN' : ''}` : '';
  const tab = (href, label) => `<a href="${href}"${nav === href ? ' class="on" aria-current="page"' : ''}>${label}</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${esc(title)} · The House</title>
<link rel="stylesheet" href="/hub.css?v=${esc(version())}">
</head>
<body>
<div class="page">
<header class="bar"><span>MACKENZIE.HOUSE</span><span class="mid">HUB</span><span class="end">${who}${me && C.OIDC_ISSUER ? `<form method="post" action="/auth/logout" class="inline signout"><button type="submit" class="quiet">Sign out</button></form>` : ''}</span></header>
${me ? `<nav class="tabs" aria-label="Hub">${tab('/', 'ROOMS')}${me.role === 'admin' ? tab('/admin', 'FAMILY &amp; KEYS') + tab('/admin/updates', 'UPDATES') + tab('/admin/keys', 'SHARED KEYS') + tab('/admin/switchboard', 'SWITCHBOARD') + tab('/admin/blueprint', 'ADD A ROOM') : ''}</nav>` : ''}
<main>${body}</main>
<footer class="bar foot"><span>HUB ${esc(version())}</span><span class="mid">NOTHING HERE LEAVES THE HOUSE</span><span class="end"></span></footer>
</div>
</body>
</html>`;
}

const hero = (title, line) => `<section class="hero"><h1>${esc(title)}</h1>${line ? `<p>${line}</p>` : ''}</section>`;

function roomCard(a) {
  const plugged = a.kind === 'plugged';
  const meta = [roomNo(a.room), plugged ? 'PLUGGED IN' : (a.version ? esc(a.version) : '')].filter(Boolean).join(' · ');
  const status = plugged ? 'ITS OWN SIGN-IN' : a.last_seen ? `CHECKED IN ${ago(a.last_seen)}` : 'HASN’T CHECKED IN YET';
  return `<a class="room${plugged ? ' plugged' : ''}" href="${esc(a.url)}">
<span class="meta">${meta || '&nbsp;'}</span>
<span class="name">${esc(a.name)}</span>
${a.about ? `<span class="about">${esc(a.about)}</span>` : ''}
<span class="status">${status}</span>
</a>`;
}

function home(me, apps) {
  const rooms = apps.length
    ? `<div class="rooms">${apps.map(roomCard).join('')}</div>`
    : `<p class="empty">No rooms yet.${me.role === 'admin' ? ' Add the first one under Family &amp; keys.' : ' An admin can give you keys.'}</p>`;
  return layout({
    title: 'Rooms', me, nav: '/',
    body: `${hero('The House', 'Everything in the house, filed.')}
<section aria-labelledby="rooms-h"><h2 id="rooms-h" class="label center">THE ROOMS</h2>${rooms}</section>`,
  });
}

function notice(n) {
  if (!n) return '';
  return `<div class="notice" role="status">${n.html ? n.html : esc(n.text)}</div>`;
}

function admin({ me, members, apps, access, note, error }) {
  const has = new Set(access.map(x => `${x.email}|${x.app}`));
  const memberRows = members.map(m => `<tr>
<td>${esc(m.name || '—')}</td><td class="mono">${esc(m.email)}</td>
<td><form method="post" action="/admin/members/role" class="inline">
<input type="hidden" name="email" value="${esc(m.email)}">
<label class="sr" for="role-${esc(m.email)}">Role for ${esc(m.email)}</label>
<select id="role-${esc(m.email)}" name="role"><option value="member"${m.role === 'member' ? ' selected' : ''}>Family</option><option value="admin"${m.role === 'admin' ? ' selected' : ''}>Admin</option></select>
<button type="submit" class="quiet">Save</button></form></td>
<td class="actions">${m.linked ? `<form method="post" action="/admin/members/reset" class="inline"><input type="hidden" name="email" value="${esc(m.email)}"><button type="submit" class="quiet" title="Unlink their Pocket ID account and sign them out everywhere">Reset sign-in</button></form>` : '<span class="mono dim">NOT SIGNED IN YET</span>'}
${m.email === me.email ? '<span class="mono dim">YOU</span>' : `<form method="post" action="/admin/members/remove" class="inline"><input type="hidden" name="email" value="${esc(m.email)}"><button type="submit" class="quiet">Take off the list</button></form>`}</td>
</tr>`).join('');

  const appRows = apps.map(a => `<tr>
<td class="mono">${esc(roomNo(a.room) || '—')}</td><td>${esc(a.name)} <span class="mono dim">${esc(a.id)}</span></td>
<td class="mono">${esc(a.url)}</td>
<td class="mono">${a.kind === 'plugged' ? 'PLUGGED IN' : `${esc(a.version || '—')} · ${ago(a.last_seen)}`}</td>
<td class="actions">${a.kind === 'built' ? `<form method="post" action="/admin/apps/key" class="inline"><input type="hidden" name="id" value="${esc(a.id)}"><button type="submit" class="quiet">New key</button></form>` : ''}
<form method="post" action="/admin/apps/remove" class="inline"><input type="hidden" name="id" value="${esc(a.id)}"><button type="submit" class="quiet">Remove</button></form></td>
</tr>`).join('');

  const keyForms = members.filter(m => m.role !== 'admin').map(m => `<form method="post" action="/admin/access" class="keys">
<input type="hidden" name="email" value="${esc(m.email)}">
<fieldset><legend>${esc(m.name || m.email)}</legend>
${apps.length ? apps.map(a => `<label class="check"><input type="checkbox" name="app" value="${esc(a.id)}"${has.has(`${m.email}|${a.id}`) ? ' checked' : ''}> ${esc(a.name)}</label>`).join('') : '<span class="dim">No rooms yet.</span>'}
</fieldset>
<button type="submit" class="quiet">Save keys</button>
</form>`).join('');

  return layout({
    title: 'Family & keys', me, nav: '/admin',
    body: `${hero('Family & keys', 'Who lives here, which rooms there are, and who has a key to which.')}
${error ? `<div class="notice" role="alert">${esc(error)}</div>` : notice(note)}

<section aria-labelledby="fam-h" class="block">
<h2 id="fam-h" class="label">THE FAMILY</h2>
<div class="scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead><tbody>${memberRows}</tbody></table></div>
<form method="post" action="/admin/members/add" class="row">
<label>Name<input name="name" maxlength="60" autocomplete="off"></label>
<label>Email (the one on their Pocket ID account)<input name="email" type="email" required maxlength="200" autocomplete="off"></label>
<label>Role<select name="role"><option value="member">Family</option><option value="admin">Admin</option></select></label>
<button type="submit">Add to the family</button>
</form>
</section>

<section aria-labelledby="rooms-h" class="block">
<h2 id="rooms-h" class="label">THE ROOMS</h2>
${apps.length ? `<div class="scroll"><table><thead><tr><th>Room</th><th>Name</th><th>Address</th><th>Version</th><th></th></tr></thead><tbody>${appRows}</tbody></table></div>` : '<p class="empty">No rooms yet.</p>'}
<form method="post" action="/admin/apps/add" class="row">
<label>Short name<input name="id" required maxlength="31" pattern="[a-z][a-z0-9-]*" placeholder="stereo" autocomplete="off"></label>
<label>Name<input name="name" required maxlength="40" placeholder="Stereo" autocomplete="off"></label>
<label>Address<input name="url" type="url" required placeholder="https://stereo.mackenzie.house" autocomplete="off"></label>
<label>Room no.<input name="room" type="number" min="1" max="99" autocomplete="off"></label>
<label>One line about it<input name="about" maxlength="140" autocomplete="off"></label>
<label>Kind<select name="kind"><option value="built">Ours (uses the Hub)</option><option value="plugged">Plugged in (its own sign-in)</option></select></label>
<button type="submit">Add the room</button>
</form>
</section>

<section aria-labelledby="keys-h" class="block">
<h2 id="keys-h" class="label">KEYS</h2>
<p class="dim">Admins have a key to every room. Everyone else gets the rooms ticked here.</p>
${keyForms || '<p class="empty">Nobody but admins yet.</p>'}
</section>`,
  });
}

const day = t => (t ? new Date(t).toISOString().slice(0, 10) : '');
const bare = v => String(v || '').replace(/^v/i, '');

function updates({ me, apps, note, error }) {
  const built = apps.filter(a => a.kind === 'built');
  const rooms = built.map(a => {
    const rel = a.releases;
    const newest = rel[0];
    const running = a.version ? rel.find(r => bare(r.tag) === bare(a.version)) : null;
    const behind = newest && a.version && bare(newest.tag) !== bare(a.version);
    const where = a.auto ? 'Keeps up to date on its own (follows stable).'
      : a.plan.follow === 'tag' ? `Stays on ${esc(a.plan.tag)}.` : 'Stays where it is.';
    const facts = [
      `RUNNING ${esc(a.version || '—')}`,
      newest ? `NEWEST ${esc(newest.tag)}` : '',
      a.repo ? `CHECKED ${ago(a.checked)}` : '',
    ].filter(Boolean).join(' · ');
    const options = rel.map(r => `<option value="${esc(r.tag)}"${(a.plan.tag || '') === r.tag ? ' selected' : ''}>${esc(r.tag)}${r.published ? ' · ' + day(r.published) : ''}</option>`).join('');
    const list = rel.slice(0, 6).map(r => `<article class="release">
<h3><span class="mono">${esc(r.tag)}</span>${r.name && r.name !== r.tag ? ` ${esc(r.name)}` : ''}<span class="mono dim"> ${day(r.published)}${running === r ? ' · RUNNING' : ''}</span></h3>
${r.notes ? `<pre class="notes">${esc(r.notes)}</pre>` : '<p class="dim">No notes with this release.</p>'}
${r.url ? `<a class="mono" href="${esc(r.url)}" rel="noreferrer">ON GITHUB</a>` : ''}
</article>`).join('');
    return `<section class="block" aria-labelledby="u-${esc(a.id)}">
<h2 id="u-${esc(a.id)}" class="label">${esc([roomNo(a.room), a.name.toUpperCase()].filter(Boolean).join(' · '))}</h2>
<p class="mono dim">${facts}</p>
<p>${where}${behind ? ` A newer version, ${esc(newest.tag)}, is ready.` : ''}</p>
${a.check_error ? `<div class="notice" role="status">${esc(a.check_error)}</div>` : ''}
<form method="post" action="/admin/updates/repo" class="row">
<input type="hidden" name="id" value="${esc(a.id)}">
<label>GitHub repo (owner/name)<input name="repo" value="${esc(a.repo || '')}" placeholder="nickmackenzie1/${esc(a.id)}" maxlength="140" autocomplete="off"></label>
<button type="submit" class="quiet">Save repo</button>
</form>
${a.repo ? `<form method="post" action="/admin/updates/plan" class="row">
<input type="hidden" name="id" value="${esc(a.id)}">
<fieldset class="plan"><legend class="sr">Updates for ${esc(a.name)}</legend>
<label class="check"><input type="radio" name="mode" value="auto"${a.auto ? ' checked' : ''}> Keep up to date on its own</label>
<label class="check"><input type="radio" name="mode" value="hold"${a.auto ? '' : ' checked'}> Stay on</label>
<label class="sr" for="pin-${esc(a.id)}">Version for ${esc(a.name)}</label>
<select id="pin-${esc(a.id)}" name="pinned"><option value="">the version it runs now</option>${options}</select>
</fieldset>
<button type="submit" class="quiet">Save</button>
</form>` : ''}
${list || (a.repo && a.checked ? '<p class="dim">No releases on GitHub yet.</p>' : '')}
</section>`;
  }).join('');
  const plugged = apps.filter(a => a.kind === 'plugged');
  return layout({
    title: 'Updates', me, nav: '/admin/updates',
    body: `${hero('Updates', 'What each room runs, what’s newer, and the notes that came with it. Each room updates itself; the Hub only says which version.')}
${error ? `<div class="notice" role="alert">${esc(error)}</div>` : notice(note)}
${built.length ? `<form method="post" action="/admin/updates/check" class="center"><button type="submit" class="quiet">Check GitHub now</button></form>${rooms}` : '<p class="empty">No rooms of ours yet. Add them under Family &amp; keys.</p>'}
${plugged.length ? `<p class="dim center">Plugged-in apps (${plugged.map(a => esc(a.name)).join(', ')}) update on their own.</p>` : ''}`,
  });
}

function sharedKeys({ me, keys, apps, note, error }) {
  const built = apps.filter(a => a.kind === 'built');
  const names = new Map(apps.map(a => [a.id, a.name]));
  const rows = keys.map(k => `<tr>
<td class="mono">${esc(k.name)}</td><td>${esc(k.note || '')}</td>
<td>${k.apps.length ? k.apps.map(id => esc(names.get(id) || id)).join(', ') : '<span class="dim">No rooms yet</span>'}</td>
<td class="mono">${ago(k.updated)}</td>
<td class="actions"><form method="post" action="/admin/keys/remove" class="inline"><input type="hidden" name="name" value="${esc(k.name)}"><button type="submit" class="quiet">Remove</button></form></td>
</tr>`).join('');
  const boxes = built.length ? built.map(a => `<label class="check"><input type="checkbox" name="app" value="${esc(a.id)}"> ${esc(a.name)}</label>`).join('') : '<span class="dim">No rooms of ours yet.</span>';
  return layout({
    title: 'Shared keys', me, nav: '/admin/keys',
    body: `${hero('Shared keys', 'API keys pasted once. Each room fetches only the ones ticked for it, with its room key. Values are never shown again, here or in any browser.')}
${error ? `<div class="notice" role="alert">${esc(error)}</div>` : notice(note)}
<section class="block" aria-labelledby="sk-h">
<h2 id="sk-h" class="label">THE KEYS</h2>
${keys.length ? `<div class="scroll"><table><thead><tr><th>Name</th><th>Note</th><th>Rooms</th><th>Changed</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="empty">No shared keys yet.</p>'}
</section>
<section class="block" aria-labelledby="sk-add">
<h2 id="sk-add" class="label">ADD OR CHANGE A KEY</h2>
<form method="post" action="/admin/keys/save" class="row">
<label>Name<input name="name" required maxlength="64" pattern="[A-Za-z][A-Za-z0-9_]+" placeholder="DISCOGS_TOKEN" autocomplete="off"></label>
<label>Value<input name="value" type="password" maxlength="4000" autocomplete="new-password"></label>
<label>Note<input name="note" maxlength="140" placeholder="Where it came from" autocomplete="off"></label>
<fieldset class="plan"><legend>Rooms that can read it</legend>${boxes}</fieldset>
<button type="submit">Save the key</button>
</form>
<p class="dim">Same name again replaces it. Leave the value empty to change only the note and the rooms.</p>
</section>`,
  });
}

const secs = ms => (ms == null ? '—' : ms < 1000 ? `${ms} MS` : ms < 120e3 ? `${(ms / 1000).toFixed(ms < 10e3 ? 1 : 0)} S` : `${Math.round(ms / 60e3)} MIN`);
const num = n => Number(n || 0).toLocaleString('en-CA');
const gb = b => (b ? `${(b / 1e9).toFixed(1)} GB` : '');

function switchboard({ me, cfg, defaults, models, loaded, status, hasClaude, rooms, summary, recent, names, note, error }) {
  const nameOf = id => esc(names.get(id) || id);
  const modelOptions = (sel, blank) => {
    const list = models.models.map(m => m.name);
    if (sel && !list.includes(sel)) list.unshift(sel);
    return (blank ? `<option value="">${esc(blank)}</option>` : '') + list.map(n => `<option value="${esc(n)}"${n === sel ? ' selected' : ''}>${esc(n)}</option>`).join('');
  };
  const now = [
    models.up ? `OLLAMA ANSWERS · ${models.models.length} MODEL${models.models.length === 1 ? '' : 'S'}` : 'OLLAMA ISN’T ANSWERING',
    loaded.length ? `ON THE CARD: ${loaded.map(m => `${esc(m.name)}${m.vram ? ' ' + gb(m.vram) : ''}`).join(', ')}` : 'NOTHING ON THE CARD',
    `${status.running.length} OF ${status.slots} BUSY`,
    status.waiting.length ? `${status.waiting.length} WAITING` : 'NOBODY WAITING',
  ];
  const busy = [...status.running.map(r => `<li><span class="mono">RUNNING</span> ${nameOf(r.app)} · ${esc(r.model)} · ${secs(r.for_ms)}</li>`),
    ...status.waiting.map(w => `<li><span class="mono dim">WAITING</span> ${nameOf(w.app)}${w.priority === 'now' ? ' (someone’s waiting)' : ''} · ${secs(w.for_ms)}</li>`)].join('');
  const roomRows = rooms.map(r => `<tr><td>${esc(r.name)} <span class="mono dim">${esc(r.id)}</span></td>
<td><label class="sr" for="m-${esc(r.id)}">Model for ${esc(r.name)}</label><select id="m-${esc(r.id)}" name="model.${esc(r.id)}">${modelOptions(r.model, 'The House default')}</select></td>
<td><label class="check"><input type="checkbox" name="fallback.${esc(r.id)}" value="1"${r.fallback ? ' checked' : ''}> Claude if Ollama can’t answer</label></td></tr>`).join('');
  const sumRows = summary.map(x => `<tr><td>${nameOf(x.app)}</td><td class="mono">${num(x.n)}</td><td class="mono">${num(x.claude)}</td><td class="mono">${num(x.failed)}</td>
<td class="mono">${secs(x.wait)}</td><td class="mono">${secs(x.run)}</td><td class="mono">${num(x.tin)} / ${num(x.tout)}</td></tr>`).join('');
  const recentRows = recent.map(x => `<tr><td class="mono">${ago(x.at)}</td><td>${nameOf(x.app)}</td><td class="mono">${esc(x.engine.toUpperCase())} · ${esc(x.model)}</td>
<td class="mono">${esc(x.kind)}${x.priority === 'now' ? ' · NOW' : ''}</td><td class="mono">${secs(x.wait_ms)} / ${secs(x.run_ms)}</td><td class="mono">${num(x.tokens_in)} / ${num(x.tokens_out)}</td>
<td>${x.ok ? (x.note ? `<span class="dim">${esc(x.note)}</span>` : '') : `Didn’t finish${x.note ? `: <span class="dim">${esc(x.note)}</span>` : ''}`}</td></tr>`).join('');
  return layout({
    title: 'Switchboard', me, nav: '/admin/switchboard',
    body: `${hero('Switchboard', 'The House’s AI. Rooms ask here instead of calling Ollama themselves: one line for the graphics card, Claude when Ollama can’t answer, and what each room used. Prompts and answers are never kept.')}
${error ? `<div class="notice" role="alert">${esc(error)}</div>` : notice(note)}
<section class="block" aria-labelledby="sb-now">
<h2 id="sb-now" class="label">NOW</h2>
<p class="mono">${now.join(' · ')}</p>
${busy ? `<ul class="plainlist">${busy}</ul>` : ''}
${models.up ? '' : `<p class="dim">Looked for it at ${esc(cfg.url)}${models.error ? ` (${esc(models.error)})` : ''}. Rooms allowed the fallback use Claude meanwhile.</p>`}
</section>
<form method="post" action="/admin/switchboard/save" class="stack">
<section class="block" aria-labelledby="sb-set">
<h2 id="sb-set" class="label">SETTINGS</h2>
<div class="row">
<label>Ollama’s address<input name="url" value="${esc(cfg.url)}" placeholder="${esc(defaults.url)}" autocomplete="off"></label>
<label>The House default model${models.models.length ? `<select name="model">${modelOptions(cfg.model)}</select>` : `<input name="model" value="${esc(cfg.model)}" autocomplete="off">`}</label>
<label>Claude model, for the fallback<input name="claude" value="${esc(cfg.claude)}" autocomplete="off"></label>
<label>At once on the card<select name="slots">${[1, 2, 3, 4].map(n => `<option${n === cfg.slots ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
</div>
<p class="dim">${hasClaude ? 'The Claude key is saved (ANTHROPIC_API_KEY under Shared keys).' : 'No Claude key yet: save ANTHROPIC_API_KEY under <a href="/admin/keys">Shared keys</a> to allow the fallback.'} One at a time suits an 8 GB card; more only helps with small models.</p>
</section>
<section class="block" aria-labelledby="sb-rooms">
<h2 id="sb-rooms" class="label">ROOMS</h2>
${rooms.length ? `<div class="scroll"><table><thead><tr><th>Room</th><th>Model</th><th>Fallback</th></tr></thead><tbody>${roomRows}</tbody></table></div>` : '<p class="empty">No rooms of ours yet.</p>'}
<div><button type="submit">Save</button></div>
</section>
</form>
<section class="block" aria-labelledby="sb-sum">
<h2 id="sb-sum" class="label">THE LAST 7 DAYS</h2>
${sumRows ? `<div class="scroll"><table><thead><tr><th>Room</th><th>Asked</th><th>Claude</th><th>Didn’t finish</th><th>Waited (avg)</th><th>Ran (avg)</th><th>Tokens in / out</th></tr></thead><tbody>${sumRows}</tbody></table></div>` : '<p class="empty">Nothing asked yet.</p>'}
</section>
<section class="block" aria-labelledby="sb-log">
<h2 id="sb-log" class="label">LATELY</h2>
${recentRows ? `<div class="scroll"><table><thead><tr><th>When</th><th>Room</th><th>Engine</th><th>Kind</th><th>Waited / ran</th><th>Tokens</th><th></th></tr></thead><tbody>${recentRows}</tbody></table></div>` : '<p class="empty">Nothing yet.</p>'}
</section>
<section class="block" aria-labelledby="sb-how">
<h2 id="sb-how" class="label">FOR A ROOM</h2>
<p>With its room key, a room sends <code class="mono">POST /api/app/ai/chat</code> with <code class="mono">{ messages, system, json, priority: "now" | "later" }</code> and gets back <code class="mono">{ text, engine, model }</code>. Rooms already written for Ollama can use <code class="mono">/api/app/ai/ollama</code> as their Ollama address instead. If the Hub is away, a room calls Ollama directly. Details in <code class="mono">docs/ROOMS.md</code>.</p>
</section>`,
  });
}

function connectionsBlock(c) {
  if (!c) return '';
  const row = (name, state, how) => `<tr><td>${name}</td><td class="mono">${state === 'ok' ? 'CONNECTED' : 'NOT YET'}</td><td>${state === 'ok' ? '' : `<span class="dim">${esc(state)}.</span> ${how}`}</td></tr>`;
  return `<section class="block" aria-labelledby="bp-conn">
<h2 id="bp-conn" class="label">WHAT THE HUB USES TO SET A ROOM UP</h2>
<div class="scroll"><table><thead><tr><th>Where</th><th>State</th><th></th></tr></thead><tbody>
${row('GitHub', c.github, 'A token that can make repos and push workflows (classic: <span class="mono">repo</span> and <span class="mono">workflow</span>), saved under <a href="/admin/keys">Shared keys</a> as GITHUB_TOKEN.')}
${row('Pocket ID', c.pocket, 'Pocket ID → Settings → Admin → API keys: a key allowed to manage clients, saved under <a href="/admin/keys">Shared keys</a> as POCKET_ID_API_KEY.')}
${row('Caddy', c.caddy, 'Once, on the TV box: let Caddy take changes from the Hub (the README’s “Caddy for Add a room”).')}
${row('Arcane', c.arcane, 'Arcane → Settings → API keys: a key, saved under <a href="/admin/keys">Shared keys</a> as ARCANE_API_KEY.')}
</tbody></table></div>
<details><summary class="mono dim">ADDRESSES</summary>
<form method="post" action="/admin/blueprint/connections" class="row">
<label>Pocket ID<input name="pocket" value="${esc(c.urls.pocket)}" autocomplete="off"></label>
<label>Caddy’s admin API<input name="caddy" value="${esc(c.urls.caddy)}" autocomplete="off"></label>
<label>Arcane<input name="arcane" value="${esc(c.urls.arcane)}" autocomplete="off"></label>
<label>Arcane environment<input name="arcane_env" value="${esc(c.urls.arcaneEnv)}" autocomplete="off"></label>
<button type="submit" class="quiet">Save</button>
</form></details>
</section>`;
}

function blueprint({ me, made, taken, note, error, form = {}, connections }) {
  const v = k => esc(form[k] || '');
  const where = form.where === 'nas' ? 'nas' : 'box';
  const used = [...new Set([...taken.keys()].filter(n => n >= 1024).sort((a, b) => a - b))].join(', ');
  const list = made.map(o => `<tr><td>${esc(o.name)} <span class="mono dim">${esc(o.id)}</span></td><td class="mono">${esc(o.host)}</td>
<td class="mono">${o.where === 'nas' ? 'NAS' : 'TV BOX'} · ${esc(o.port)}</td><td class="mono">${esc(o.made)}</td>
<td class="actions"><a class="mono" href="/admin/blueprint/room?id=${esc(o.id)}">PROGRESS</a> · <a class="mono" href="/admin/blueprint/download?id=${esc(o.id)}">STARTER</a></td></tr>`).join('');
  return layout({
    title: 'Add a room', me, nav: '/admin/blueprint',
    body: `${hero('Add a room', 'A new app for the House. Fill this in and the Hub does the rest: the GitHub repo with a starter (the House’s sign-in, look, AI, notifications, build and deploy), the Pocket ID client, the address in Caddy, and the app running in Arcane.')}
${error ? `<div class="notice" role="alert">${esc(error)}</div>` : notice(note)}
<section class="block" aria-labelledby="bp-h">
<h2 id="bp-h" class="label">THE NEW ROOM</h2>
<form method="post" action="/admin/blueprint/make" class="row">
<label>Name<input name="name" required maxlength="40" pattern="[A-Za-z][A-Za-z0-9 \-]*" placeholder="Pantry" value="${v('name')}" autocomplete="off"></label>
<label>Short name<input name="id" maxlength="31" pattern="[a-z][a-z0-9\-]*" placeholder="pantry" value="${v('id')}" autocomplete="off"></label>
<label>Address<span class="suffix"><input name="sub" maxlength="41" pattern="[a-z][a-z0-9\-]*" placeholder="pantry" value="${v('sub')}" autocomplete="off"><span class="mono dim">.mackenzie.house</span></span></label>
<label>Port<input name="port" type="number" required min="1024" max="65535" placeholder="8700" value="${v('port')}" autocomplete="off"></label>
<label>One line about it<input name="about" maxlength="140" placeholder="What’s in the cupboards." value="${v('about')}" autocomplete="off"></label>
<label>Runs on<select name="where"><option value="box"${where === 'box' ? ' selected' : ''}>The TV box (Arcane pulls the image)</option><option value="nas"${where === 'nas' ? ' selected' : ''}>The NAS (deploy.sh builds it)</option></select></label>
<label>GitHub account<input name="owner" maxlength="39" value="${v('owner') || 'nickmackenzie1'}" autocomplete="off"></label>
<button type="submit">Make the room</button>
</form>
<p class="dim">Leave the short name and address empty to use the name. Ports already taken: ${used}.</p>
</section>
<section class="block" aria-labelledby="bp-what">
<h2 id="bp-what" class="label">WHAT EVERY STARTER HAS</h2>
<ul class="plainlist">
<li>Sign-in with Pocket ID, and the Hub deciding who has a key (remembered when the Hub is away).</li>
<li>The House look: the Hub’s stylesheet and design tokens, the room switcher, no emoji.</li>
<li>AI through Switchboard, straight to Ollama when the Hub is away. ntfy for a quiet nudge.</li>
<li>GitHub tests, a release and an image on every push; a compose file for Arcane; a deploy script for the NAS.</li>
<li>A CLAUDE.md with the House’s rules, a README and a handoff file.</li>
</ul>
</section>
${connectionsBlock(connections)}
${list ? `<section class="block" aria-labelledby="bp-made"><h2 id="bp-made" class="label">MADE SO FAR</h2><div class="scroll"><table><thead><tr><th>Room</th><th>Address</th><th>Where</th><th>Made</th><th></th></tr></thead><tbody>${list}</tbody></table></div></section>` : ''}`,
  });
}

function blueprintMade({ me, o, steps, job, STEPS }) {
  const word = { done: 'DONE', doing: 'WORKING ON IT', waiting: 'NEXT', stuck: 'STOPPED HERE' };
  const anyStuck = STEPS.some(([n]) => job.steps[n] === 'stuck');
  const allDone = STEPS.every(([n]) => job.steps[n] === 'done');
  const rows = STEPS.map(([n, label], i) => {
    const st = job.steps[n] || 'waiting';
    const notes = (job.notes[n] || []).map(t => `<li>${n === 'open' && /^https:/.test(t) ? `<a href="${esc(t)}" rel="noreferrer">${esc(t)}</a>` : esc(t)}</li>`).join('');
    return `<li class="step ${esc(st)}"><span class="mono num">${String(i + 1).padStart(2, '0')}</span><div><h3>${esc(label)} <span class="mono dim">${word[st] || ''}</span></h3>${notes ? `<ul class="plainlist dim">${notes}</ul>` : ''}</div></li>`;
  }).join('');
  const line = job.running ? 'The Hub is setting it up. This page keeps itself up to date; you can leave it.'
    : allDone ? `${esc(o.name)} is up. Give family a key on <a href="/admin">Family &amp; keys</a>.`
    : anyStuck ? 'It stopped at the step below. Fix what it says, then try again: finished steps are kept.'
    : 'Not started yet.';
  return layout({
    title: o.name, me, nav: '/admin/blueprint',
    body: `${hero(o.name, `${esc(o.about)} ${line}`)}
<section class="block" aria-labelledby="pr-h">
<h2 id="pr-h" class="label">${esc(o.host.toUpperCase())} · ${o.where === 'nas' ? 'NAS' : 'TV BOX'} · PORT ${esc(o.port)}</h2>
<ol class="steps">${rows}</ol>
${!job.running && !allDone ? `<form method="post" action="/admin/blueprint/run"><input type="hidden" name="id" value="${esc(o.id)}"><button type="submit">${anyStuck ? 'Try again' : 'Start'}</button></form>` : ''}
</section>
<section class="block" aria-labelledby="pr-more">
<h2 id="pr-more" class="label">ALSO</h2>
<p><a class="mono" href="/admin/blueprint/download?id=${esc(o.id)}">DOWNLOAD THE STARTER</a> <span class="dim">(the same files that went to GitHub)</span></p>
<details><summary class="mono dim">DOING IT BY HAND INSTEAD</summary>
<pre class="code">${esc(steps.git)}</pre>
<pre class="code">Pocket ID client: ${esc(steps.pocket.name)}, callback ${esc(steps.pocket.callback)}</pre>
<pre class="code">${esc(steps.caddy)}</pre>
<pre class="code">${esc(steps.env)}</pre>
</details>
</section>`,
  }).replace('<meta name="color-scheme" content="dark">', `<meta name="color-scheme" content="dark">${job.running ? '\n<meta http-equiv="refresh" content="4">' : ''}`);
}

const plain = (title, me, line) => layout({ title, me, body: hero(title, line) });
const signedOut = () => plain('The front door', null, 'The Hub’s sign-in isn’t set up yet. Whoever runs the House needs to add Pocket ID to its settings.');
const signInProblem = line => plain('Not signed in', null, `${line} <a href="/auth/login">Try again</a>.`);
const signedOutDone = () => plain('Signed out', null, 'You’re signed out of the Hub. <a href="/auth/login">Sign in again</a>.');
const notFamily = email => plain('Not on the list yet', null, `You’re signed in as ${esc(email)}, but that address isn’t in the family list. Ask whoever runs the House to add you.`);
const notAdmin = me => plain('Admins only', me, 'This room is for whoever runs the House.');
const notFound = me => plain('Nothing here', me, 'This door doesn’t lead anywhere. <a href="/">Back to the rooms</a>.');
const oops = me => plain('Something went wrong', me, 'The Hub tripped over something. Nothing was lost. Try again in a moment.');

module.exports = { home, admin, updates, sharedKeys, switchboard, blueprint, blueprintMade, signedOut, signInProblem, signedOutDone, notFamily, notAdmin, notFound, oops, esc, version };
