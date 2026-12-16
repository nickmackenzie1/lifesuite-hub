# Hub (the House)

The hub for the user's family of self-hosted apps, together called **the House** (`mackenzie.house`; working name was
"Life Suite"): Desk (was THING: tasks, life), Stereo (was CRATE DIGGER: music), Library (movies and records), and more
to come. App names follow `docs/DESIGN.md`, Names. The hub is shared plumbing: who the family members are, which
apps each person can open, the app switcher, shared keys and notifications. **It never stores or changes an app's own
data.** `docs/HANDOFF.md` has the decisions made so far, the open questions and the backlog.

## Rules (from the user, these override everything; they apply to every app in the suite)
- **One front door: our own WireGuard VPN, no Cloudflare** (user, 2026-12-04; replaces the Cloudflare Tunnel + Access
  decision of 2026-11-30). wg-easy runs on the TV box (192.168.4.25); the eero forwards exactly one port, UDP 51820, to
  it; the Synology's DDNS name (synology.me) keeps the address current. Nothing else is forwarded, no app is ever on the
  public internet, and no traffic goes through a third party. Outside the house, family devices switch the VPN on and
  use the apps at their home addresses. Each device has its own key and is revoked by deleting it in wg-easy.
  **Sign-in is Pocket ID** (passkeys, OpenID Connect) at id.mackenzie.house (user, 2026-12-15): the Hub is an OIDC
  client (`server/oidc.js`) and gives its own session; each room becomes its own Pocket ID client next. The old
  Cloudflare `Cf-Access-Jwt-Assertion` check still runs only if `CF_ACCESS_*` is set.
- **Sensitive apps get their own stricter sign-in:** cameras (NVR) and money (budget). Only named accounts, shorter
  sessions. Never rely on the shared front door alone for these.
- **Each kind of data has one owner app.** Other apps ask the owner (the hub introduces them); nobody keeps a copy that
  can drift.
- **Apps keep working when the hub is down.** Music keeps playing, logs keep logging, a recent sign-in is accepted;
  only hub features (switcher, admin) pause.
- **Secrets stay on the NAS only:** `.env`, `certs/`, `data/`. Never commit them or send them to the browser.
- **Every push gets a new release number:** run `npm run bump` (or `npm run bump minor`) before committing.
- **Real, curated data only:** no AI-written text in the UI (no generated summaries, trivia or recommendations from a
  model's own memory). Show real sources, credited, or nothing. AI may only do invisible plumbing.
- **Calm, anxiety-safe UI:** no alarming red, no countdown pressure, no badge counts, no nagging. Plain labels.
- **No emoji in the UI.** Lucide icons.
- **Design: `docs/DESIGN.md`** is the look and voice for every app in the suite (tokens in `design/tokens.css`). Read it
  before designing or building a screen; change it by pull request, saying why.
- When the user mentions an idea, add it to the bottom of `docs/HANDOFF.md`.

## How the Hub is built
- Node 22, **no npm dependencies** in the Hub itself (dev-only tools for tests are fine). Storage is `node:sqlite`.
- Rooms may use their own stack: Desk and Stereo are plain Node like the Hub; Library is TypeScript + Express +
  better-sqlite3 with a Preact PWA (repo `keeper`). The shared rules above are about behaviour and look, not stack.
- One Docker container on the Synology, deployed like Desk and Stereo (push to `main` → CI → `stable` → the NAS follows
  `stable` with `deploy.sh`).
- Each push to `main` also publishes `ghcr.io/nickmackenzie1/lifesuite-hub:stable` (and `:v<version>`) for machines
  that pull an image instead of building (the TV box, via Arcane).
- The user develops on Windows.

## Commits
Commit to `main` with a one-line message saying what changed for the user. Keep reformatting in its own commit.
