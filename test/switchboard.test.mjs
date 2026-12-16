// Switchboard end to end: a fake Ollama (slow on purpose, so the queue shows) and a fake Claude; rooms call the real
// Hub with their keys. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// fake Ollama: records how many chats run at once
let busy = 0, peak = 0, order = [], ollamaUp = true, lastBody = null;
const ollama = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const j = body ? JSON.parse(body) : {};
  if (req.url === '/api/tags') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b', size: 5e9 }, { name: 'gemma3:4b', size: 3e9 }] })); }
  if (req.url === '/api/ps') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b', size_vram: 6e9 }] })); }
  if (req.url === '/api/chat') {
    lastBody = j;
    busy++; peak = Math.max(peak, busy); order.push(j.messages.at(-1).content);
    await new Promise(r => setTimeout(r, 60));
    busy--;
    if (j.stream === false) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ model: j.model, message: { role: 'assistant', content: `echo:${j.messages.at(-1).content}` }, done: true, prompt_eval_count: 11, eval_count: 7 })); }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(JSON.stringify({ message: { content: 'he' }, done: false }) + '\n');
    await new Promise(r => setTimeout(r, 20));
    res.write(JSON.stringify({ message: { content: 'llo' }, done: false }) + '\n');
    return res.end(JSON.stringify({ done: true, prompt_eval_count: 5, eval_count: 2 }) + '\n');
  }
  res.writeHead(404); res.end();
});
await new Promise(r => ollama.listen(0, '127.0.0.1', r));
const OLLAMA = `http://127.0.0.1:${ollama.address().port}`;

// fake Claude
let claudeCalls = [];
const claude = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  claudeCalls.push({ key: req.headers['x-api-key'], body: JSON.parse(body) });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ content: [{ type: 'text', text: 'from claude' }], usage: { input_tokens: 20, output_tokens: 3 } }));
});
await new Promise(r => claude.listen(0, '127.0.0.1', r));

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-sb-'));
for (const k of ['CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'OIDC_ISSUER', 'GITHUB_TOKEN', 'ANTHROPIC_API_KEY']) delete process.env[k];
process.env.HUB_DEV_EMAIL = 'dad@example.com';
process.env.OLLAMA_URL = OLLAMA;
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${claude.address().port}`;

const db = require('../server/db.js');
const { handle } = require('../server/app.js');
db.ensureAdmin('dad@example.com');
const hub = http.createServer(handle);
await new Promise(r => hub.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${hub.address().port}`;
const mail = db.addApp({ id: 'mailbox', name: 'Mailbox', url: 'https://mail.mackenzie.house', kind: 'built' });
const music = db.addApp({ id: 'music', name: 'Music', url: 'https://stereo.mackenzie.house', kind: 'built' });
const as = key => ({ authorization: `Bearer ${key}`, 'content-type': 'application/json' });
const ask = (key, body) => fetch(`${base}/api/app/ai/chat`, { method: 'POST', headers: as(key), body: JSON.stringify(body) });

test.after(() => { hub.close(); ollama.close(); claude.close(); });

test('a room asks and gets an answer from Ollama, with the House default model', async () => {
  const r = await ask(mail.token, { system: 'Be brief.', messages: [{ role: 'user', content: 'hi' }], json: true });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.text, 'echo:hi');
  assert.equal(j.engine, 'ollama');
  assert.equal(j.model, 'qwen3:8b');
  assert.deepEqual(j.tokens, { in: 11, out: 7 });
  assert.equal(lastBody.format, 'json');
  assert.equal(lastBody.messages[0].role, 'system');
});

test('no key, or a made-up one, gets nothing', async () => {
  assert.equal((await fetch(`${base}/api/app/ai/chat`, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await ask('nope', { prompt: 'x' })).status, 401);
});

test('one at a time on the card, and people waiting go before background work', async () => {
  peak = 0; order = [];
  const first = ask(mail.token, { prompt: 'bg1', priority: 'later' });
  await new Promise(r => setTimeout(r, 10)); // bg1 is on the card now
  const jobs = [ask(mail.token, { prompt: 'bg2', priority: 'later' }), ask(music.token, { prompt: 'person', priority: 'now' })];
  await Promise.all([first, ...jobs]);
  assert.equal(peak, 1);
  assert.deepEqual(order, ['bg1', 'person', 'bg2']);
});

test('the admin picks a model per room, and the log shows who used what without keeping prompts', async () => {
  const f = await fetch(`${base}/admin/switchboard/save`, { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ url: OLLAMA, model: 'qwen3:8b', claude: 'claude-haiku-5-5', slots: '1', 'model.music': 'gemma3:4b' }) });
  assert.equal(f.status, 303);
  const j = await (await ask(music.token, { prompt: 'secret words' })).json();
  assert.equal(j.model, 'gemma3:4b');
  const m = await (await fetch(`${base}/api/app/ai/models`, { headers: as(music.token) })).json();
  assert.equal(m.default, 'gemma3:4b');
  assert.deepEqual(m.models, ['gemma3:4b', 'qwen3:8b']);
  const page = await (await fetch(`${base}/admin/switchboard`)).text();
  assert.match(page, /OLLAMA ANSWERS/);
  assert.match(page, /Mailbox/);
  assert.doesNotMatch(page, /secret words/);
  const dbFile = fs.readFileSync(path.join(process.env.DATA_DIR, 'hub.db'));
  assert.equal(dbFile.includes('secret words'), false, 'prompts never reach the Hub’s database');
});

test('when Ollama is down: Claude answers for rooms allowed it, the others get a plain no', async () => {
  db.saveKey({ name: 'ANTHROPIC_API_KEY', value: 'sk-test', note: '', apps: [] });
  await fetch(`${base}/admin/switchboard/save`, { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ url: 'http://127.0.0.1:1', model: 'qwen3:8b', claude: 'claude-haiku-5-5', slots: '1', 'fallback.mailbox': '1' }) });
  const ok = await ask(mail.token, { system: 'S', messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }], json: true });
  assert.equal(ok.status, 200);
  const j = await ok.json();
  assert.equal(j.engine, 'claude');
  assert.equal(j.text, 'from claude');
  const c = claudeCalls.at(-1);
  assert.equal(c.key, 'sk-test');
  assert.equal(c.body.model, 'claude-haiku-5-5');
  assert.equal(c.body.messages.length, 1, 'turns from the same side are joined');
  assert.match(c.body.system, /JSON only/);
  const no = await ask(music.token, { prompt: 'x' });
  assert.equal(no.status, 503);
  assert.match((await no.json()).error, /fallback is off/);
  const page = await (await fetch(`${base}/admin/switchboard`)).text();
  assert.match(page, /ISN’T ANSWERING/);
  // put Ollama back for the rest
  await fetch(`${base}/admin/switchboard/save`, { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ url: OLLAMA, model: 'qwen3:8b', claude: 'claude-haiku-5-5', slots: '1', 'fallback.mailbox': '1' }) });
});

test('Ollama’s own API passes through the queue, streaming included', async () => {
  const tags = await (await fetch(`${base}/api/app/ai/ollama/api/tags`, { headers: as(mail.token) })).json();
  assert.equal(tags.models.length, 2);
  const s = await fetch(`${base}/api/app/ai/ollama/api/chat`, { method: 'POST', headers: as(mail.token), body: JSON.stringify({ messages: [{ role: 'user', content: 'stream me' }] }) });
  assert.equal(s.status, 200);
  const lines = (await s.text()).trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.map(l => l.message?.content || '').join(''), 'hello');
  assert.equal(lastBody.model, 'qwen3:8b', 'the House default fills in a missing model');
  assert.equal((await fetch(`${base}/api/app/ai/ollama/api/pull`, { method: 'POST', headers: as(mail.token), body: '{}' })).status, 404, 'no pulling or deleting models through the Hub');
  const last = db.aiRecent(1)[0];
  assert.equal(last.kind, 'chat');
  assert.equal(last.tokens_out, 2);
});
