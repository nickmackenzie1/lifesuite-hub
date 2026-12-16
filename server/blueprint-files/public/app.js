// __NAME__ in the browser. Who's signed in, and the other rooms they have a key to (from the Hub, through the room's server).
(async () => {
  const $ = s => document.querySelector(s);
  try {
    const v = await (await fetch('/version.json')).json();
    $('#ver').textContent = `__UPPER__ ${v.version}`;
  } catch {}
  try {
    const r = await fetch('/api/me');
    if (r.status === 401) return location.replace('/auth/login?next=' + encodeURIComponent(location.pathname));
    const me = await r.json();
    $('#who').textContent = (me.name || me.email).toUpperCase();
    const nav = $('#rooms');
    for (const room of me.rooms || []) {
      const a = document.createElement('a');
      a.href = room.url; a.textContent = room.name.toUpperCase();
      if (new URL(room.url, location.href).host === location.host) { a.className = 'on'; a.setAttribute('aria-current', 'page'); }
      nav.append(a);
    }
    if (!nav.children.length) nav.remove();
  } catch {}
})();
