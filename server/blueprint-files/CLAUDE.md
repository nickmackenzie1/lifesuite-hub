# __NAME__

__ABOUT__ A room in the House (`mackenzie.house`), made from the Hub's Blueprint on __DATE__. The suite's rules and
plumbing live in `nickmackenzie1/lifesuite-hub` (`CLAUDE.md`, `docs/HANDOFF.md`, `docs/ROOMS.md`, `docs/DESIGN.md`).
`docs/HANDOFF.md` here has this room's decisions and backlog.

## Rules (from the user, the House's rules; these override everything)
- **One front door: our own WireGuard VPN, no Cloudflare, no Tailscale.** Never expose a room to the internet (no port
  forwarded, no Let's Encrypt HTTP challenge). Outside the house, family devices use the VPN.
- **Sign-in is Pocket ID** (passkeys) at id.mackenzie.house (`server/oidc.js`); the Hub says who has a key to this
  room (`server/hub.js`). Sensitive rooms (cameras, money) get stricter sign-in: named accounts, shorter sessions.
- **Apps keep working when the Hub is down.** A recent yes from the Hub is remembered; AI goes straight to Ollama.
- **Each kind of data has one owner app.** Ask the owner through the Hub; never keep a copy that can drift.
- **Secrets stay on the server only:** `.env`, `certs/`, `data/`. Never commit them or send them to the browser.
- **Every push gets a new release number:** run `npm run bump` (or `npm run bump minor`) before committing.
- **Real, curated data only:** no AI-written text in the UI. Show real sources, credited, or nothing. AI only as
  invisible plumbing, through Switchboard (`server/ai.js`).
- **Calm, anxiety-safe UI:** no alarming red, no countdown pressure, no badge counts, no nagging. Plain labels.
- **No emoji in the UI.** Lucide icons.
- **Look:** `docs/DESIGN.md` and `design/tokens.css` in lifesuite-hub; `public/room.css` starts as the Hub's own.
- When the user mentions an idea, add it to the bottom of `docs/HANDOFF.md`.

## How it's built
- Node 22, no npm dependencies. `server.js` (requests, sign-in), `server/` (oidc, sessions, hub, ai, notify),
  `public/` (pages). Storage: add `node:sqlite` when the room has data of its own, in `DATA_DIR`.
- Runs on __WHERE_NAME__ at port __PORT__, at https://__HOST__ (Caddy on the TV box).
- Push to `main` → CI tests → `stable` + a release + `ghcr.io/__OWNER__/__ID__:stable`. __DEPLOY_LINE__
- The user develops on Windows.

## Tests
`npm test` (node --test, `test/`).

## Commits
Commit to `main` with a one-line message saying what changed for the user, in plain words. Keep reformatting in its
own commit.
