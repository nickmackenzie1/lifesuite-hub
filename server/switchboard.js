'use strict';
/* Switchboard: one AI gateway for the House. Rooms (Mailbox, Music, Chameleon, Request, Panel…) ask the Hub, with
   their room key, instead of calling Ollama themselves. The Hub lines the requests up so they don't fight over the
   one GPU (people waiting go first, background work after), picks the model (one default, or one per room), falls
   back to Claude when Ollama can't answer (only for rooms allowed to, with the shared key ANTHROPIC_API_KEY), and
   logs what each room used: times and token counts, never the prompt or the answer.
   AI is plumbing only in the House: whatever a room shows still follows the "no AI-written text" rule. */
const db = require('./db');

const DEFAULTS = {
  url: process.env.OLLAMA_URL || 'http://192.168.4.25:11434',
  model: process.env.OLLAMA_MODEL || 'qwen3:8b',
  claude: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
  slots: 1,
};
const cfg = () => ({
  url: db.setting('ai.url', DEFAULTS.url).replace(/\/+$/, ''),
  model: db.setting('ai.model', DEFAULTS.model),
  claude: db.setting('ai.claude', DEFAULTS.claude),
  slots: Math.min(Math.max(+db.setting('ai.slots', DEFAULTS.slots) || 1, 1), 4),
});
const roomModel = id => db.setting(`ai.model.${id}`, '');
const roomFallback = id => db.setting(`ai.fallback.${id}`, '') === '1';
const claudeKey = () => db.keyValue('ANTHROPIC_API_KEY') || process.env.ANTHROPIC_API_KEY || '';

class AIError extends Error { constructor(msg, status = 502) { super(msg); this.status = status; this.friendly = true; } }

/* ---- the queue ---- */
const MAX_QUEUE = 200;
const queue = []; // { priority, app, start(), reject, at }
let running = 0;
const runningNow = new Map(); // id → { app, model, since }
let nextId = 1;

function pump() {
  while (running < cfg().slots && queue.length) {
    const i = queue.findIndex(j => j.priority === 'now');
    const job = queue.splice(i >= 0 ? i : 0, 1)[0];
    running++;
    job.start();
  }
}
// waits for a free slot; returns release()
function slot(app, priority, model) {
  if (queue.length >= MAX_QUEUE) return Promise.reject(new AIError('Switchboard is very busy. Try again in a minute.', 503));
  return new Promise(resolve => {
    const id = nextId++;
    const at = Date.now();
    queue.push({
      priority, app, at,
      start: () => {
        runningNow.set(id, { app, model, since: Date.now() });
        let done = false;
        resolve({ waited: Date.now() - at, release: () => { if (done) return; done = true; running--; runningNow.delete(id); pump(); } });
      },
    });
    pump();
  });
}
const status = () => ({
  slots: cfg().slots,
  running: [...runningNow.values()].map(r => ({ app: r.app, model: r.model, for_ms: Date.now() - r.since })),
  waiting: queue.map(j => ({ app: j.app, priority: j.priority, for_ms: Date.now() - j.at })),
});

/* ---- Ollama ---- */
const isDown = e => e && (e.name === 'TimeoutError' || e.name === 'AbortError' || /fetch failed|ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|socket/i.test(String(e.message) + String(e.cause && e.cause.code)));

let tagsCache = null, tagsAt = 0;
async function models(force) {
  if (!force && tagsCache && Date.now() - tagsAt < 30e3) return tagsCache;
  try {
    const r = await fetch(`${cfg().url}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    tagsCache = { up: true, models: (j.models || []).map(m => ({ name: m.name, size: m.size || 0 })).sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (e) { tagsCache = { up: false, models: [], error: e.message }; }
  tagsAt = Date.now();
  return tagsCache;
}
async function loaded() {
  try {
    const r = await fetch(`${cfg().url}/api/ps`, { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    return (j.models || []).map(m => ({ name: m.name, vram: m.size_vram || 0 }));
  } catch { return []; }
}

async function ollamaChat({ model, messages, json, options, timeoutMs }) {
  const r = await fetch(`${cfg().url}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model, messages, stream: false, ...(json ? { format: 'json' } : {}), ...(options ? { options } : {}) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `Ollama: HTTP ${r.status}`); e.status = r.status; throw e; }
  return { text: (j.message && j.message.content) || '', tokens_in: j.prompt_eval_count || 0, tokens_out: j.eval_count || 0 };
}

/* ---- Claude, the fallback ---- */
async function claudeChat({ model, system, messages, json, maxTokens, timeoutMs }) {
  const key = claudeKey();
  if (!key) throw new AIError('No Claude key: save ANTHROPIC_API_KEY under Shared keys.', 503);
  const turns = [];
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const last = turns[turns.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content; else turns.push({ role: m.role, content: String(m.content || '') });
  }
  if (!turns.length || turns[0].role !== 'user') turns.unshift({ role: 'user', content: '(continue)' });
  const sys = [system, json ? 'Answer with JSON only, no other text.' : ''].filter(Boolean).join('\n\n');
  const r = await fetch(`${(process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '')}/v1/messages`, {
    method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: maxTokens, messages: turns, ...(sys ? { system: sys } : {}) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new AIError(`Claude: ${(j.error && j.error.message) || `HTTP ${r.status}`}`, 502);
  return { text: (j.content || []).filter(c => c.type === 'text').map(c => c.text).join(''), tokens_in: (j.usage || {}).input_tokens || 0, tokens_out: (j.usage || {}).output_tokens || 0 };
}

/* ---- the one call rooms use ----
   { messages: [{ role, content }], system?, model?, json?, options?, priority?: 'now'|'later', max_tokens?, timeout_s? }
   → { text, engine: 'ollama'|'claude', model, wait_ms, run_ms, tokens: { in, out } } */
function cleanMessages(b) {
  const list = Array.isArray(b.messages) ? b.messages : typeof b.prompt === 'string' ? [{ role: 'user', content: b.prompt }] : [];
  const out = list.slice(0, 200).map(m => ({ role: ['system', 'user', 'assistant'].includes(m && m.role) ? m.role : 'user', content: String((m && m.content) ?? '').slice(0, 400000) }));
  if (!out.length) throw new AIError('Send messages (or a prompt).', 400);
  return out;
}

async function chat(app, b) {
  const messages = cleanMessages(b);
  const system = typeof b.system === 'string' ? b.system.slice(0, 100000) : '';
  const withSystem = system ? [{ role: 'system', content: system }, ...messages] : messages;
  const priority = b.priority === 'now' ? 'now' : 'later';
  const model = String(b.model || roomModel(app.id) || cfg().model).slice(0, 80);
  const timeoutMs = Math.min(Math.max(+b.timeout_s || 180, 5), 900) * 1000;
  const fallbackOK = roomFallback(app.id) && b.fallback !== false;
  const base = { app: app.id, kind: 'chat', priority };

  const { waited, release } = await slot(app.id, priority, model);
  const t0 = Date.now();
  let failure;
  try {
    const r = await ollamaChat({ model, messages: withSystem, json: !!b.json, options: b.options, timeoutMs });
    const out = { text: r.text, engine: 'ollama', model, wait_ms: waited, run_ms: Date.now() - t0, tokens: { in: r.tokens_in, out: r.tokens_out } };
    db.logAI({ ...base, engine: 'ollama', model, wait_ms: waited, run_ms: out.run_ms, tokens_in: r.tokens_in, tokens_out: r.tokens_out });
    return out;
  } catch (e) {
    failure = e;
  } finally { release(); }

  // Ollama couldn't answer: off, unreachable, too slow, or a server error. A bad request (4xx) is the room's to fix.
  const reason = isDown(failure) ? 'Ollama didn’t answer' : failure.status >= 500 ? `Ollama: ${failure.message}` : null;
  if (!reason || !fallbackOK) {
    db.logAI({ ...base, engine: 'ollama', model, wait_ms: waited, run_ms: Date.now() - t0, ok: false, note: String(failure.message).slice(0, 200) });
    throw new AIError(reason ? `${reason}, and Claude fallback is off for this room.` : `Ollama: ${failure.message}`, reason ? 503 : (failure.status || 502));
  }
  const t1 = Date.now();
  const cm = cfg().claude;
  try {
    const r = await claudeChat({ model: cm, system, messages, json: !!b.json, maxTokens: Math.min(Math.max(+b.max_tokens || 2048, 16), 8192), timeoutMs });
    const out = { text: r.text, engine: 'claude', model: cm, wait_ms: waited, run_ms: Date.now() - t1, tokens: { in: r.tokens_in, out: r.tokens_out }, note: reason };
    db.logAI({ ...base, engine: 'claude', model: cm, wait_ms: waited, run_ms: out.run_ms, tokens_in: r.tokens_in, tokens_out: r.tokens_out, note: reason });
    return out;
  } catch (e) {
    db.logAI({ ...base, engine: 'claude', model: cm, wait_ms: waited, run_ms: Date.now() - t1, ok: false, note: String(e.message).slice(0, 200) });
    throw e instanceof AIError ? e : new AIError(`Claude: ${e.message}`);
  }
}

/* ---- Ollama's own API, passed through the queue ----
   For rooms already written against Ollama: point them at <HUB_URL>/api/app/ai/ollama with the room key and nothing
   else changes. Streaming answers are passed along as they come; the GPU slot is held until the stream ends. */
const PASS = new Set(['api/chat', 'api/generate', 'api/embed', 'api/embeddings', 'api/tags', 'api/show', 'api/ps', 'api/version']);
const NO_QUEUE = new Set(['api/tags', 'api/show', 'api/ps', 'api/version']);

async function passthrough(app, sub, req, res, rawBody) {
  if (!PASS.has(sub)) throw new AIError('Switchboard passes on chat, generate, embed, tags, show, ps and version only.', 404);
  let body = null;
  if (rawBody) { try { body = JSON.parse(rawBody); } catch { throw new AIError('That wasn’t valid JSON.', 400); } }
  if (body && /^api\/(chat|generate|embed|embeddings)$/.test(sub) && !body.model) body.model = roomModel(app.id) || cfg().model;
  const model = body && body.model ? String(body.model) : '';
  const priority = String(req.headers['x-priority'] || '').toLowerCase() === 'now' ? 'now' : 'later';
  const queued = !NO_QUEUE.has(sub);
  const { waited, release } = queued ? await slot(app.id, priority, model) : { waited: 0, release: () => {} };
  const t0 = Date.now();
  let up;
  try {
    up = await fetch(`${cfg().url}/${sub}`, {
      method: req.method, headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15 * 60e3),
    });
  } catch (e) {
    release();
    // a plain (non-streaming) chat can still fall back to Claude, answered in Ollama's shape
    if (sub === 'api/chat' && body && body.stream === false && isDown(e) && roomFallback(app.id)) {
      const r = await chat(app, { messages: body.messages, model: undefined, json: body.format === 'json', fallback: true, priority }).catch(err => { throw err; });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Switchboard-Engine': r.engine });
      return res.end(JSON.stringify({ model: r.model, created_at: new Date().toISOString(), message: { role: 'assistant', content: r.text }, done: true, prompt_eval_count: r.tokens.in, eval_count: r.tokens.out }));
    }
    if (queued) db.logAI({ app: app.id, engine: 'ollama', model, kind: sub.slice(4), priority, wait_ms: waited, run_ms: Date.now() - t0, ok: false, note: String(e.message).slice(0, 200) });
    throw new AIError('Ollama didn’t answer.', 503);
  }
  res.writeHead(up.status, { 'Content-Type': up.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store', 'X-Switchboard-Engine': 'ollama' });
  let tail = '', tin = 0, tout = 0;
  const note = chunk => {
    tail = (tail + chunk).slice(-4096);
    for (const line of tail.split('\n')) { try { const j = JSON.parse(line); if (j.done || j.prompt_eval_count != null) { tin = j.prompt_eval_count || tin; tout = j.eval_count || tout; } } catch { /* partial line */ } }
  };
  try {
    if (up.body) {
      const dec = new TextDecoder();
      for await (const chunk of up.body) {
        if (queued) note(dec.decode(chunk, { stream: true }));
        if (!res.write(chunk)) await new Promise(r => res.once('drain', r));
        if (res.destroyed) break;
      }
    }
  } finally {
    res.end();
    release();
    if (queued) db.logAI({ app: app.id, engine: 'ollama', model, kind: sub.slice(4), priority, wait_ms: waited, run_ms: Date.now() - t0, tokens_in: tin, tokens_out: tout, ok: up.ok, note: up.ok ? '' : `HTTP ${up.status}` });
  }
}

/* ---- settings from the admin page ---- */
function save(f, apps) {
  const url = String(f.get('url') || '').trim();
  if (url && !/^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(url)) throw new db.HubError('Ollama’s address looks like http://192.168.4.25:11434.');
  db.setSetting('ai.url', url === DEFAULTS.url ? '' : url);
  db.setSetting('ai.model', f.get('model') === DEFAULTS.model ? '' : f.get('model'));
  db.setSetting('ai.claude', f.get('claude') === DEFAULTS.claude ? '' : f.get('claude'));
  const slots = String(f.get('slots') || '1');
  db.setSetting('ai.slots', slots === '1' ? '' : String(Math.min(Math.max(+slots || 1, 1), 4)));
  for (const a of apps.filter(x => x.kind === 'built')) {
    db.setSetting(`ai.model.${a.id}`, f.get(`model.${a.id}`) || '');
    db.setSetting(`ai.fallback.${a.id}`, f.get(`fallback.${a.id}`) ? '1' : '');
  }
  tagsCache = null;
}

module.exports = { chat, passthrough, models, loaded, status, cfg, DEFAULTS, roomModel, roomFallback, claudeKey, save, AIError };
