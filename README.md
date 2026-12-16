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
- **Add a room** (Blueprint, Hub → Add a room): name, address and port in, a starter repo out (sign-in, Hub client,
  Switchboard, ntfy, the House look, CI image, compose file, deploy script, CLAUDE.md), plus the Pocket ID, Caddy and
  `.env` steps filled in. The room is added to the Hub with its key.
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

## Working on it
Node 22.5 or newer, nothing to install. `npm test` runs the tests (a fake Pocket ID signs tokens; the real Hub checks
them). To click around on your own computer: `set HUB_DEV_EMAIL=you@example.com` (Windows) then `npm start`, and open
http://localhost:8686. Run `npm run bump` before every push.
