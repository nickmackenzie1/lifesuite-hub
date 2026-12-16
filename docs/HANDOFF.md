# LIFE SUITE hub: handoff

## Where this came from (2026-11-30)
The user has three self-hosted apps on the Synology (THING, CRATE DIGGER, Library) and wants a whole series of them,
"Life Suite" (name not final). Each app had its own sign-in, its own copy of the shared core and its own way in from
outside. The user's idea: a LifeSuite hub that runs first, that the apps connect to, with an admin page to add family
members and control which apps they can use.

## Decisions so far
- **The hub is plumbing, not a data store.** It knows who the members are, which apps exist, who may open which app,
  the shared API keys and the push channel. Tasks stay in THING, music in CRATE DIGGER (`kexp.db` etc.), the shelf in
  Library.
- **Front door: Cloudflare Tunnel + Access** for the whole suite ("its working great" for Library). Cloudflare does the
  login; the hub reads who Cloudflare let in (verified signed token, never a bare header), matches the email to a
  family member, and applies their app access. So the hub stores no passwords.
- **Family members and per-app access** are set in the hub's admin page (user, 2026-11-30: "add members and control the
  apps, add family etc"). Each app decides what's shared by the household and what's personal (the shelf and recipes
  are shared; your THING tasks and KEXP listening are yours).
- **Two kinds of apps in the directory:**
  - *Built* (THING, CRATE DIGGER, Library, Recipes, …): use the hub's sign-in directly and register with a manifest.
  - *Plugged in* (Immich, a camera app, Paperless-ngx, …): have their own login at first; the hub lists them in the
    switcher and links to them, and may show small things from their APIs. Single sign-on can come later.
- **Apps talk to each other through an introduction:** the hub tells app A where app B is and gives it a pass; A then
  asks B directly. That keeps "one owner per kind of data" real.
- **Apps survive a hub restart** (see CLAUDE.md).

## Open questions
- **Guests?** Will anyone outside the household ever get in (grandparents seeing photos, a babysitter checking a
  recipe)? If yes, the hub needs a guest level from the start.
- ~~Who owns the record list?~~ Answered by the code (2026-12-01): **Library owns it.** Library syncs the Discogs
  collection and wantlist and already serves them read-only at `/api/share/records` (with `SHARE_TOKEN`) for Stereo.
- **Kids' accounts:** when, and what they can open.
- ~~Name~~: decided 2026-11-30. The suite is **the House**; every app is named after a room or thing in a house
  (Hub, Library, Stereo, Desk, Kitchen, Manual, Corkboard, Fridge, Stickers, Ledger, Porch, Cabinet, Almanac). The list
  and the rule are in `docs/DESIGN.md`, Names.
- **Cameras:** can the Synology handle recording, or should that be on other hardware / Synology's own camera software?

## Progress
- **2026-12-01, Hub 0.2:** backlog steps 1–4 are built and tested: the server (Node 22, `node:sqlite`, Docker,
  deploy.sh following `stable`, CI that tests, promotes and publishes a release with notes), sign-in from Cloudflare
  Access (signature, audience, issuer, expiry), the admin page (family, roles, rooms, keys), the front page of rooms,
  and the room API (`docs/ROOMS.md`). Not yet: the Cloudflare app on the NAS (README, Setting it up).
- **2026-12-01, Library joins (keeper repo):** `server/src/house.ts` checks Cloudflare's signature itself, asks the Hub
  who has a key (remembered 12 h; Cloudflare's sign-in alone if the Hub is away), takes names from the Hub (`/api/me`)
  and says hello with its version. Off until its four `.env` lines are filled in. 14 checks in `house-test.ts`.

## Backlog: the hub
1. Hub skeleton: Node 22 server, `node:sqlite`, Docker, behind the Cloudflare Tunnel (e.g. `mackenzie.house` or
   `hub.mackenzie.house`).
2. Sign-in from Cloudflare Access: verify `Cf-Access-Jwt-Assertion` (keys from the team's `/cdn-cgi/access/certs`,
   audience tag, expiry), map email → member.
3. Admin page: add family members, set which apps each can open.
4. Directory: each app registers a small manifest (name, address, icon, version, what it can share); a calm app
   switcher every app can show; a "what's running" page.
5. First app on the hub: CRATE DIGGER switches to the hub's sign-in. Update its "never expose the NAS" rule to "only
   through the suite's Cloudflare front door" at the same time.
6. Keys in one place: API keys (Discogs, ListenBrainz, Genius, setlist.fm, TMDB…) pasted once in the hub; each app gets
   only the keys it needs. CRATE DIGGER's Settings → Connections moves here.
7. Library and THING join.
8. Notifications: one push channel to phones that any app can send through.
9. Shared core: the shell, themes, notifications and sign-in screen that THING and CRATE DIGGER copy by hand today
   move into one place; each app pulls a pinned version with a small script (still no npm dependencies).
10. Backups: every app's database copied on a schedule.

## Backlog: apps for the suite (user, 2026-11-30)
**Build**
- **Recipes**, pulled out of THING into its own app (household-shared). Later: meal planning, a grocery list built
  from the week's recipes.
- **House manual on `mackenzie.wiki`:** paint colours and where they're used, furnace filter size, appliance model
  numbers and manuals, warranty end dates, where the water shut-off is. A gentle maintenance list (furnace filter,
  smoke alarm batteries, eavestroughs) with no nagging.
- **Kitchen screen:** a wall tablet / old iPad with a calm page from every app: tonight's recipe, today's family
  calendar, what's playing in CRATE DIGGER, the weather.
- **Kids' art archive:** photograph or scan drawings, sort by date, keep the best. Images stored in Immich, a small app
  on top for the archive view.
- **Chore chart** for when the 5-year-old's ready: stickers, not points, nothing pressuring.
- **Budget, maybe our own** (user: "mybe i want to make my own"), instead of plugging in Actual Budget. Sensitive:
  its own stricter Cloudflare Access rule, like the cameras.
- **This day, across the suite:** on any date, photos from Immich, what was playing, the recipe made, the record
  bought. A family timeline built only from real data the apps already hold.

**Plug in**
- **Immich** for photos (backup, browsing, uploads): "just immich support cuz its awesome".
- **Cameras (NVR):** the most sensitive app in the suite. Own stricter Access rule.
- **Paperless-ngx** for documents (receipts, tax papers, manuals); pairs with the house manual.

**Also mentioned**
- One hunt list for thrift trips (Library's DVD upgrades + the Discogs wantlist + books/games), a view across apps.
- Books and board games as sections of Library rather than new apps.
- Home Assistant if lights, sensors or the thermostat ever come into it.

## Ideas: the hub as the house's app shelf (user, 2026-11-30)
"The ability to pull from the repos the latest versions, keep them updated if auto update is selected, install new
ones, get patch notes, announcements of new ones etc, plugins too that apply to whatever. Make it sick."
- **Versions from GitHub Releases.** Each app's CI already tags green builds and publishes a release with notes
  (CRATE DIGGER does). The hub reads those: what's running (the app's manifest) vs the newest release.
- **Updates, auto or by hand, per app.** Auto-update on/off and a quiet window ("overnight"). Only releases that passed
  CI. If a new version doesn't start, the old one keeps running.
- **How the hub updates an app: decided 2026-11-30, the safer way.** The hub never gets the Docker socket. It only
  records "app X should be on version Y" (and "install app Z"); each app's own deploy script, already checking every
  few minutes, reads that and does the work. The hub can't touch the NAS beyond its own container.
- **Installing new apps** from a catalogue (a list of the suite's repos): clone, write its .env from the hub's keys,
  start it, register it in the directory.
- **Patch notes and announcements** on a notices board: release notes from every app, plus "new on the shelf".
- **Plugins that apply to whatever:** suite plugins any app's shared core can load (holo foil cards, a now-playing band,
  suite themes), switched on per app from the hub.
- **Design:** the Library look: black and white, one vibrant purple, uneasy-not-creepy, dry collector humour.
  First sketch: the "LIFE SUITE hub sketch" design canvas (front room + one app page).

## Backlog added while building (2026-12-01)
- Self-host the three fonts (Jost, IBM Plex Mono, Inter) in `public/fonts/` so nothing is fetched from Google; until
  then the CSS falls back to Futura / system fonts.
- A tiny shared helper for rooms (verify the Cloudflare token, ask the Hub, cache answers for when it's away), so each
  room doesn't rewrite `docs/ROOMS.md` by hand. Belongs in the shared core.
- The room switcher as something a room can show (it can read `/api/app/directory` today).
- Updates page (the "safer way" from the shelf ideas): read each room's GitHub releases, show patch notes, record
  "room X should be on version Y" for its deploy script.

## Progress, 2026-12-02
- **Desk joined the House** (cadence `server/lib/house.js`, 0.49.2): Cloudflare's token plus a key from the Hub skips
  the password; the password still works. Desk stays LAN-only until the user changes Desk's "never expose the NAS" rule.
- **Updates page** (Hub → Updates): each room's GitHub repo, its releases with their notes as written on GitHub, and
  per room "keep up to date on its own" or "stay on <version>". Rooms ask `GET /api/app/update` from their deploy.sh
  (snippet in `docs/ROOMS.md`). **Desk's deploy.sh asks (cadence 0.49.3).** Library next
  (Library deploys images with `update.sh`, so its version of this is "which image tag").
- **Shared keys** (Hub → Shared keys): paste once, tick the rooms; rooms read `GET /api/app/keys`. Values never go back
  to a browser. Stored as plain text in `data/hub.db` on the NAS (same as the `.env` files they replace). **No room
  reads them yet**: Desk's API keys (Discogs, ListenBrainz, TMDB…) are the first candidates.
- Design for other chats: Desk and Library now have a `CLAUDE.md` line pointing at `docs/DESIGN.md` here. Desk gets the
  House look as a theme, never by rewriting its base styles (it has many themes). Stereo's repo still needs that line.


## Ideas: new rooms, and the TV box (user, 2026-12-03)
**New machine:** a TV box (Bazzite, RX 580 8 GB, 64 GB RAM) at `192.168.4.25`, managed with Arcane. Ollama runs there
on the GPU (`:11434`, LAN only) for invisible plumbing (speech to entry, reading a photo). Decided: **Immich runs on
the TV box** with the photo library on a Synology share and its database on the box's own disk.

New room ideas the user said yes to:
- **Crib:** a baby log (feeds, sleep, nappies, milestones). Hands-free entry: say it, Whisper + Ollama on the TV box
  turn it into the entry that was said (plumbing only). Calm: no targets, no "overdue" alerts.
- **Doorframe:** the kids' heights and milestones over the years, like pencil marks on a door frame. Feeds Almanac.
- **Pantry:** what's in the cupboards. Snap a receipt or a shelf and a vision model reads it (plumbing). Open question:
  Kitchen's grocery list or Pantry's, one owner only.
- **Intercom:** a house voice assistant (Home Assistant voice + Ollama) that answers by asking the owner rooms
  ("what's for dinner?" asks Kitchen) and reads back their real data, never its own.
- **Garage** (car service, warranties) folds into Manual's gentle maintenance list rather than a new room.

Parked, because they break "no AI-written text in the UI" (only if that rule changes):
- **Nightstand:** bedtime stories written by a model and read aloud.
- **Mailbox:** school emails and bills summarised into to-dos. A version that only files them into Cabinet would fit.

## Decided: our own VPN instead of Cloudflare (user, 2026-12-04)
The user dropped Cloudflare ("we set up all this infrastructure and we rely on Cloudflare"). Outside access is now
WireGuard (wg-easy, rootful Podman on the TV box), one forwarded port (UDP 51820 on the eero), and the Synology DDNS name
for the address. Working on the user's phone over cellular.
Open, for the next work on sign-in:
- **Who is this person, without Cloudflare Access?** Options: each wg-easy client has a fixed VPN address (10.8.0.x)
  that the hub could map to a family member; or the hub's own sign-in (passkeys) for every room. At home, on Wi-Fi,
  there is no VPN address, so the hub needs its own sign-in either way.
- **Library** still runs a Cloudflare tunnel at keeper.mackenzie.house and its House sign-in checks Cloudflare's token;
  to be retired (stop cloudflared on the NAS, delete the tunnel in Cloudflare Zero Trust), reached over the VPN after.
- Pocket ID for the House sign-in (user, 2026-12-10, https://pocket-id.org/blog/pocket-id-v3): a self-hosted,
  passkey-only sign-in (OpenID Connect) with users, groups and signup links. It could answer "who is this person,
  without Cloudflare Access?": the Hub and the rooms sign in through it, and Immich, Open WebUI, Arcane, Paperless,
  Audiobookshelf and HomeBox can use it too (one family login). Needs HTTPS and a fixed name (passkeys are tied to a
  domain), e.g. id.mackenzie.house with a certificate on the home network.

## Decided: Pocket ID is the House sign-in (user, 2026-12-15)
The user wants one easy, passkey sign-in for the whole House before the family tests the apps. Pocket ID runs on the TV
box at id.mackenzie.house (behind Caddy, wildcard certificate). Plan:
- **Built rooms** (Hub, Desk, Stereo/Music, Library) are each their own Pocket ID OIDC client, sharing one small sign-in
  module (Node's crypto only). Pocket ID says who you are; the Hub still says which rooms you can open (`/api/me`,
  `/api/app/member`), remembered by each room so they keep working when the Hub is down.
- **Plugged-in apps** with OIDC (Immich, Open WebUI, Arcane, Paperless, Audiobookshelf, HomeBox) sign in with Pocket ID
  directly. Apps without it get Tinyauth (Pocket ID login) in Caddy with `forward_auth`; phone apps that can't pass a
  login page (Subsonic clients) keep their own login.
- **Sensitive rooms** (cameras, budget) get their own Pocket ID client, shorter sessions and a Pocket ID group.
- Done 2026-12-15: the Hub's sign-in (`/auth/login`, `/auth/callback`, `/auth/logout`, `server/oidc.js`): code flow with
  PKCE, ID token checked (signature RS/PS/ES/EdDSA, issuer, audience, expiry, nonce), state tied to the browser,
  sessions stored hashed for 30 days, each email tied to the first Pocket ID account (`members.oidc_sub`, reset from the
  Family page). Next: Desk, Library, Music.

## Idea: add rooms and addresses from the Hub (user, 2026-12-15)
"Where can I manage and make new ones visually in the hub", instead of pasting Caddyfile blocks and Pocket ID settings
in a terminal. One "Add a room" form (name, address like music.mackenzie.house, which box and port, Pocket ID yes/no)
that: adds the route through Caddy's admin API on the TV box (the wildcard certificate and AdGuard's
*.mackenzie.house already cover any new name); creates the Pocket ID OIDC client through Pocket ID's API (an API key
made in Pocket ID), with the callback filled in; and shows the client ID and secret once to paste into the room's
`.env` (or hands them to the room like a shared key). Also lists what's already routed. Open: Caddy's admin API listens
on localhost only by default; the Hub runs on the NAS, so either a small helper on the box or an admin listener on the
LAN locked to the NAS's address. Changes made through the API should be written back to the Caddyfile so a restart
keeps them.

## Idea: Blueprint, a starter repo for new rooms (user, 2026-12-15)
Every new app sets up the same things again: the GHCR build action, the compose file, Caddy, Pocket ID sign-in, the
design tokens, ntfy and a deploy script. One template repo would turn a new room into a ten-minute job and keep them all
consistent. Pieces to take from what exists: the Hub's `server/oidc.js` (also in Music as `server/lib/oidc.js`), the
CI image job from cratedigger/cadence, `deploy.sh`, `design/tokens.css` + `docs/DESIGN.md`, the room API client
(`docs/ROOMS.md`), a CLAUDE.md with the House rules. Pairs with "Add a room from the Hub" above.

## Idea: Switchboard, one AI gateway for the House (user, 2026-12-15)
Mailbox, Stereo, Chameleon, Request and Panel all call qwen3 on the one RX 580. Switchboard would queue those requests
so they don't fight over the GPU, handle the Claude fallback in one place, and log what each app used. (The user's
note was cut off after "Panel's m…"; ask what the rest was.) Still plumbing only: the "no AI-written text in the UI"
rule applies to whatever the rooms show.

## Built: Switchboard and Blueprint, as pages in the Hub (user, 2026-12-15: "build those two pages into hub")
Not separate apps (two empty repos, nickmackenzie1/blueprint and nickmackenzie1/switchboard, were made first and can be
deleted on GitHub).
- **Switchboard** (`server/switchboard.js`, Hub → Switchboard): rooms call `/api/app/ai/chat` or the Ollama
  passthrough with their room key. One queue (slots: 1 by default, for the 8 GB RX 580), "now" before "later", a House
  default model and a model per room (the user's note was cut off at "Panel's m…"; read as Panel's model settings
  living here), Claude fallback per room with the shared key ANTHROPIC_API_KEY (default model claude-haiku-5-5), a log
  of times and token counts (`ai_log`, 30 days, never prompts or answers). Rooms fall back to Ollama directly when the
  Hub is down. Not done yet: moving Mailbox, Music, Chameleon, Request and Panel over to it (each room's own change).
- **Blueprint** (`server/blueprint.js`, `server/blueprint-files/`, Hub → Add a room): a form makes a starter repo
  (.tar.gz), adds the room with its key, and shows the GitHub, Pocket ID, Caddy, `.env` and run steps filled in. The
  starter's own tests run in the Hub's tests. Not done yet: creating the GitHub repo, the Pocket ID client and the
  Caddy route for you (the "add rooms and addresses from the Hub" idea above: Pocket ID's API and Caddy's admin API).

## Built: Add a room does everything (user, 2026-12-15: pasting the steps "is a no starter")
`server/builder.js`: after the form, a background job (progress on the room's page, refreshing itself) makes the
private GitHub repo and pushes the starter through the Git Data API (GITHUB_TOKEN with repo + workflow), makes the
Pocket ID client and a secret (v3 API `/api/admin/clients`, POCKET_ID_API_KEY), adds the address to the running Caddy
through its admin API (route `@id` house-room-<id>, first in the *.mackenzie.house subroute; put back every five
minutes if Caddy restarted), waits for the GitHub run on that commit, then makes and starts the Arcane project
(Arcane 3: `/api/agents/0/projects` multipart + `/deploy?action=up`; Arcane 2: `/api/environments/0/projects` +
`/up`; ARCANE_API_KEY) with a named data volume and `user: "0:0"` for rootless Podman. A fresh room key and the client
secret go only into Arcane's `.env`; the Hub stores neither. Every step is safe to run again. NAS rooms stop before
Arcane with the one command to run there. One-time setup (keys, Caddy admin listener locked to the NAS by firewalld):
README, "Add a room: set up once". Open: Caddy changes aren't written to the Caddyfile (the Hub re-adds them); if the
user ever wants them permanent, the Caddyfile could `import` a folder the Hub writes through a helper on the box.

