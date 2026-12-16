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

Use the NAS address (its LAN IP and HUB_PORT), not `https://hub.mackenzie.house`: a room's server talks to the
Hub directly. Inside a Docker container `localhost` is the container itself, so give the NAS's IP.

Lost it? "New key" makes another (the old one stops working).

## 2. Who is this person? (Pocket ID)

Each room is its own Pocket ID OIDC client (Pocket ID → Administration → OIDC Clients) and signs people in itself with
the Hub's module (`server/oidc.js` in the Hub; the standalone copy rooms use is `server/blueprint-files/server/oidc.js`,
also in Music as `server/lib/oidc.js`). That gives the room the person's email; then it asks the Hub whether they have
a key (step 3). The easiest start is the Hub's **Add a room** page (Blueprint), which hands you a starter with all of
this wired up.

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

## 4. AI: Switchboard

Rooms don't call Ollama themselves: they ask the Hub, which lines requests up for the one GPU (people waiting first),
picks the model (Hub → Switchboard: one default, or one per room), falls back to Claude for rooms allowed it (shared key
`ANTHROPIC_API_KEY`), and logs times and token counts per room. Prompts and answers are never kept.

| Call | Answer |
|---|---|
| `POST /api/app/ai/chat` with `{ messages, system?, json?, priority?: "now"\|"later", model?, timeout_s? }` | `{ text, engine: "ollama"\|"claude", model, wait_ms, run_ms, tokens: { in, out } }` |
| `GET /api/app/ai/models` | `{ up, default, models: [...], fallback }` |
| `/api/app/ai/ollama/api/chat` (and generate, embed, embeddings, tags, show, ps, version) | Ollama's own API, through the queue. For rooms already written against Ollama: use `<HUB_URL>/api/app/ai/ollama` as the Ollama address and add the room key. `X-Priority: now` puts a request ahead. Pulling or deleting models isn't passed on. |

If the Hub doesn't answer, a room calls Ollama directly (`OLLAMA_URL`), so AI keeps working when the Hub is down
(`server/blueprint-files/server/ai.js` does this). AI stays plumbing: the "no AI-written text in the UI" rule holds.

