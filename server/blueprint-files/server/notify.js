'use strict';
/* A quiet nudge to phones through ntfy (NTFY_URL + NTFY_TOPIC in .env; NTFY_TOKEN if the topic is protected).
   The House is calm: default priority, plain words, no alarms, and only for something a person would want to know.
   const notify = require('./server/notify');  await notify('The grocery list is ready', { title: '__NAME__' }); */
const URL_ = String(process.env.NTFY_URL || '').replace(/\/+$/, '');
const TOPIC = String(process.env.NTFY_TOPIC || '');
const TOKEN = String(process.env.NTFY_TOKEN || '');

async function notify(message, { title = '__NAME__', click, tags } = {}) {
  if (!URL_ || !TOPIC) return false;
  try {
    const r = await fetch(`${URL_}/${encodeURIComponent(TOPIC)}`, {
      method: 'POST', body: String(message).slice(0, 4000), signal: AbortSignal.timeout(8000),
      headers: { Title: title, Priority: '3', ...(click ? { Click: click } : {}), ...(tags ? { Tags: tags } : {}), ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) },
    });
    return r.ok;
  } catch (e) { console.warn('ntfy', e.message); return false; }
}

module.exports = notify;
