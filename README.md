# Hub

The Hub for the House, a family of self-hosted apps (rooms) on the house Synology: who's in the family, which rooms each
person can open, and the list of rooms. Each room keeps its own data; the Hub is the plumbing between them.
People sign in with a passkey through Pocket ID (id.mackenzie.house); from outside the house, over the House's own
WireGuard VPN. No Cloudflare.

- `docs/DESIGN.md`: how every room looks and reads (open to contributions: change it in a pull request).
- `docs/ROOMS.md`: how a room connects to the Hub.
- `docs/HANDOFF.md`: decisions so far, open questions, and the backlog.

## What works today
- Sign-in with Pocket ID (OpenID Connect code flow with PKCE; the ID token's signature, issuer, audience, expiry and
  nonce are checked). Each email is tied to the first Pocket ID account that signs in with it; an admin can reset that.
  Sessions last 30 days (`HUB_SESSION_DAYS`).
- The family list: add people, make them admins, take them off. The admin from `.env` can never be locked out.
- The rooms: add your own rooms (each gets a key, shown once) and plugged-in ones (listed and linked).
- Keys: tick which rooms each family member can open. Admins can open everything.
- The front page: the rooms you have a key to.
- **Switchboard** (Hub → Switchboard): the House's AI. Rooms ask the Hub instead of Ollama; one queue for the GPU
  (people waiting first), a model per room, Claude when Ollama can't answer (rooms allowed it), and what each room used.
- **Add a room** (Hub → Add a room): name, address and port in, a running app out. The Hub makes the private GitHub
  repo and pushes a starter (sign-in, Hub client, Switchboard, ntfy, the House look, CI image, compose file, deploy
  script, CLAUDE.md), makes the Pocket ID client, adds the address to Caddy, waits for the image, and starts it in
  Arcane with its `.env`. Progress shows step by step; "Try again" carries on from a stop. Secrets go straight into
  the room's `.env` in Arcane and are never kept by the Hub.
- An API the rooms call with their key: is this person allowed in, which rooms can they see, and "I'm up, on version X".

## Setting it up on the NAS

1. **Pocket ID:** at https://id.mackenzie.house → Administration → OIDC Clients → Add. Name **Hub**, callback URL
   `https://hub.mackenzie.house/auth/callback`. Copy the **client ID** and **client secret**. While there, under
   Application Configuration, turn off letting users edit their own email (the Hub matches people by email).
2. **Caddy on the TV box:** add `hub.mackenzie.house` → `192.168.4.21:8686`, like the other names.
3. **On the NAS:**
   ```sh
   cd /volume1/docker
   git clone https://github.com/nickmackenzie1/lifesuite-hub.git hub
   cd hub
   cp .env.example .env   # fill in the OIDC_* lines, HUB_URL, ADMIN_EMAIL (and GITHUB_TOKEN for private repos)
   sh deploy.sh --force
   ```
   `ADMIN_EMAIL` must be the email on your Pocket ID account.
4. **Keep it up to date:** Synology Task Scheduler → a task as root every 5 minutes running
   `cd /volume1/docker/hub && sh deploy.sh`. It follows the `stable` branch (only versions that passed their tests) and
   puts the old version back if a new one won't start. The log is `data/deploy.log`.
5. Open `https://hub.mackenzie.house`, sign in with your passkey, and add the family and the rooms under
   **Family & keys**. Each person's email in the Hub must match their Pocket ID email.
6. **Switchboard:** the Hub looks for Ollama at `http://192.168.4.25:11434` (change it on the Switchboard page). The
   box's firewall must let the NAS reach port 11434. For the Claude fallback, save `ANTHROPIC_API_KEY` under Shared keys.

## Running it on the TV box (Arcane), the usual way

Like Music, the box pulls `ghcr.io/nickmackenzie1/lifesuite-hub:stable` and Arcane keeps it up to date. Once:
`podman network create house` (the Hub and Caddy share it, so the Hub reaches Caddy's admin API as `caddy:2019` and
nothing else can). Arcane project `hub`, compose:

```yaml
services:
  hub:
    image: ghcr.io/nickmackenzie1/lifesuite-hub:stable
    container_name: hub
    restart: unless-stopped
    env_file: .env
    user: "0:0"            # rootless Podman: root in the container is the box user, so /data is writable
    ports: ["8686:8686"]
    volumes: ["hub-data:/data"]
    extra_hosts: ["id.mackenzie.house:host-gateway"]
    networks: [default, house]
volumes: { hub-data: {} }
networks: { house: { external: true } }
```

and in its `.env`, besides the Pocket ID lines: `OLLAMA_URL=http://host.containers.internal:11434`,
`CADDY_ADMIN_URL=http://caddy:2019`, `ARCANE_URL=http://host.containers.internal:3552`,
`ROOM_HUB_URL=http://host.containers.internal:8686`. Caddy joins `house` too, its admin listens on `0.0.0.0:2019`
with `origins caddy:2019`, and port 2019 is not published. Caddy reaches the Hub as `host.containers.internal:8686`.

## Add a room: set up once

The Hub needs four things to set rooms up on its own. The Add a room page shows which are connected.
1. **GitHub:** a token that can make repos and push workflows (classic token: `repo` and `workflow`), saved under
   Shared keys as `GITHUB_TOKEN`.
2. **Pocket ID:** Settings → Admin → API keys → a key allowed to manage clients, saved as `POCKET_ID_API_KEY`.
3. **Arcane:** Settings → API keys → a key, saved as `ARCANE_API_KEY`. Arcane must be able to pull from ghcr.io
   (the same as for Music: public images, or ghcr.io credentials under Arcane's registries).
4. **Caddy on the TV box:** let it take changes from the Hub, and only from the Hub.
   - At the top of `~/caddy/Caddyfile`, in the global options block:
     ```
     {
         admin 0.0.0.0:2019 {
             origins 192.168.4.25:2019
         }
     }
     ```
   - Publish the port in Caddy's compose file (`- "2019:2019"`) and recreate it.
   - Only the NAS may reach it:
     ```sh
     sudo firewall-cmd --permanent --add-rich-rule='rule priority="-10" family="ipv4" source address="192.168.4.21" port port="2019" protocol="tcp" accept'
     sudo firewall-cmd --permanent --add-rich-rule='rule priority="-5" family="ipv4" port port="2019" protocol="tcp" reject'
     sudo firewall-cmd --reload
     ```
   Addresses added this way live in the running Caddy; when Caddy restarts from its Caddyfile, the Hub puts them back
   within five minutes.

## Working on it
Node 22.5 or newer, nothing to install. `npm test` runs the tests (a fake Pocket ID signs tokens; the real Hub checks
them). To click around on your own computer: `set HUB_DEV_EMAIL=you@example.com` (Windows) then `npm start`, and open
http://localhost:8686. Run `npm run bump` before every push.
