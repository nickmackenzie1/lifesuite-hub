# Connecting a room (app) to the Hub

How Library, Stereo, Desk and every room built later talk to the Hub. Plugged-in apps (Photos, Porch) don't do any
of this: the Hub only lists and links to them.

## 1. Add the room in the Hub

Hub → Family & keys → The rooms → add it as **Ours**. The Hub shows the room's key **once**. Put it in the room's
`.env` on the NAS:

```
HUB_URL=http://192.168.1.10:8686   # the Hub's address on the NAS (its LAN IP and HUB_PORT)
HUB_KEY=<the key>
```

Use the NAS address, not `https://hub.mackenzie.house`: Cloudflare Access sits in front of that one and would stop a
room's server from reaching the Hub (it has no person to sign in). Inside a Docker container `localhost` is the
container itself, so give the NAS's IP.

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
| `GET /api/app/update` | `{ follow: "stable" }`, `{ follow: "tag", tag: "v0.49.2" }` or `{ follow: "stay" }`: which version the room's deploy script should run (Hub → Updates). |
| `GET /api/app/keys` | `{ keys: { DISCOGS_TOKEN: "…" } }`: the shared keys ticked for this room (Hub → Shared keys). Server side only; never pass them to a browser. |

### Updates: the room's deploy.sh asks, then does it

The Hub never touches Docker. Each room's `deploy.sh` asks which version to run and keeps its own health check and
rollback. Releases are tagged `v<version>` by CI (Hub and Desk already do this). Desk's `deploy.sh` does this already
(copy from there). The piece to add near the top of
`deploy.sh`, in place of the fixed `origin/stable`:

```sh
# the House: ask the Hub which version to run; if the Hub is away, do what it said last time (or follow stable)
PLAN=$(wget -qO- --header="Authorization: Bearer $HUB_KEY" "$HUB_URL/api/app/update" 2>/dev/null) && echo "$PLAN" > data/hub-plan.json \
  || PLAN=$(cat data/hub-plan.json 2>/dev/null || echo '{"follow":"stable"}')
case "$PLAN" in
  *'"follow":"stay"'*) exit 0 ;;
  *'"follow":"tag"'*) TAG=$(echo "$PLAN" | sed 's/.*"tag":"\([^"]*\)".*/\1/'); git fetch -q origin "refs/tags/$TAG:refs/tags/$TAG"; TARGET="refs/tags/$TAG" ;;
  *) git fetch -q origin stable; TARGET=origin/stable ;;
esac
NEW=$(git rev-parse "$TARGET^{commit}")
```

`HUB_URL` and `HUB_KEY` come from the room's `.env`. A pinned version is only ever one of the room's own releases.

### Shared keys

Read them at start-up (and now and then), and fall back to the room's own `.env` value when the Hub is away or has
none, so a room never stops because the Hub restarted: `process.env.DISCOGS_TOKEN || hubKeys.DISCOGS_TOKEN`, whichever
order the room prefers. Keep them in memory; don't write them to disk.

## 4. Keep working when the Hub is down (house rule)

- Cache each `member` answer for a while (12 hours is a good start) and use the cached answer if the Hub doesn't
  reply. A person who was allowed this morning is still allowed while the Hub restarts.
- If there's no cached answer and the Hub is unreachable, let in only the person in the room's own `ADMIN_EMAIL`, and
  say plainly that the Hub is away.
- Never stop the room's real work (playing, logging, saving) because the Hub didn't answer.

## 5. Look and words

`docs/DESIGN.md`: the shared frame (top bar, breadcrumb `THE HOUSE / <ROOM>`, room number, type, orange accent, calm
rules) wraps the room; the inside can have its own character.
