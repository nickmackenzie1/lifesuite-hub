# Connecting a room (app) to the Hub

How Library, Stereo, Desk and every room built later talk to the Hub. Plugged-in apps (Photos, Porch) don't do any
of this: the Hub only lists and links to them.

## 1. Add the room in the Hub

Hub → Family & keys → The rooms → add it as **Ours**. The Hub shows the room's key **once**. Put it in the room's
`.env` on the NAS:

```
HUB_URL=https://hub.mackenzie.house
HUB_KEY=<the key>
```

Lost it? "New key" makes another (the old one stops working).

## 2. Who is this person? (the room checks Cloudflare itself)

Every room sits behind the same Cloudflare Access team as the Hub, so each request already carries a signed
`Cf-Access-Jwt-Assertion`. The room verifies it the same way the Hub does (`server/access.js` in the Hub repo: copy it;
the room's own AUD tag goes in its `.env`). That gives the room the person's email without asking the Hub anything.

## 3. Ask the Hub (server to server, never from the browser)

All calls send `Authorization: Bearer $HUB_KEY`.

| Call | Answer |
|---|---|
| `GET /api/app/member?email=…` | `{ member: { email, name, role } \| null, allowed: true\|false }`: is this person family, and do they have a key to this room? |
| `GET /api/app/directory?email=…` | `{ rooms: [{ id, name, url, kind, about, room }] }`: the rooms this person can open, for a room switcher. |
| `POST /api/app/hello` with `{ "version": "0.2.5" }` | Tells the Hub the room is up and which version it runs. Call it at start-up and every few minutes. |

## 4. Keep working when the Hub is down (house rule)

- Cache each `member` answer for a while (12 hours is a good start) and use the cached answer if the Hub doesn't
  reply. A person who was allowed this morning is still allowed while the Hub restarts.
- If there's no cached answer and the Hub is unreachable, let in only the person in the room's own `ADMIN_EMAIL`, and
  say plainly that the Hub is away.
- Never stop the room's real work (playing, logging, saving) because the Hub didn't answer.

## 5. Look and words

`docs/DESIGN.md`: the shared frame (top bar, breadcrumb `THE HOUSE / <ROOM>`, room number, type, orange accent, calm
rules) wraps the room; the inside can have its own character.
