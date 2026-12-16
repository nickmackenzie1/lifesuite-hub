'use strict';
/* AI through Switchboard, the Hub's one line for the graphics card (Hub → Switchboard). If the Hub is away, __NAME__
   calls Ollama directly (OLLAMA_URL), so nothing stops. AI is plumbing only in the House: never show its words as the
   room's own text (CLAUDE.md, "Real, curated data only").

   const ai = require('./server/ai');
   const { text } = await ai.chat({ system: 'Pull out the dates.', messages: [{ role: 'user', content: body }], json: true });
   priority: 'now' when a person is waiting for the answer, 'later' (the default) for background work. */
const hub = require('./hub');
const OLLAMA = String(process.env.OLLAMA_URL || 'http://192.168.4.25:11434').replace(/\/+$/, '');
const MODEL = String(process.env.OLLAMA_MODEL || 'qwen3:8b');

async function chat({ messages, system = '', json = false, priority = 'later', model, timeout_s = 180 } = {}) {
  if (hub.on()) {
    try {
      return await hub.call('/api/app/ai/chat', { method: 'POST', timeout: (timeout_s + 600) * 1000, body: JSON.stringify({ messages, system, json, priority, model, timeout_s }) });
    } catch (e) {
      if (!/fetch failed|ECONNREFUSED|EHOSTUNREACH|TimeoutError|HTTP 5\d\d/.test(String(e.message) + String(e.name) + String(e.cause && e.cause.code))) throw e;
      console.warn(`Switchboard away (${e.message}); asking Ollama directly`);
    }
  }
  const r = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeout_s * 1000),
    body: JSON.stringify({ model: model || MODEL, stream: false, messages: system ? [{ role: 'system', content: system }, ...messages] : messages, ...(json ? { format: 'json' } : {}) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `Ollama: HTTP ${r.status}`);
  return { text: (j.message && j.message.content) || '', engine: 'ollama', model: model || MODEL, tokens: { in: j.prompt_eval_count || 0, out: j.eval_count || 0 } };
}

module.exports = { chat };
