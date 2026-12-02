# Hub

The Hub for the House, a family of self-hosted apps (rooms) on the house Synology: who's in the family, which rooms each
person can open, and the list of rooms. Each room keeps its own data; the Hub is the plumbing between them.
Everything comes in through Cloudflare Tunnel + Cloudflare Access, and the Hub checks Cloudflare's signature on every
request.

- `docs/DESIGN.md`: how every room looks and reads (open to contributions: change it in a pull request).
- `docs/ROOMS.md`: how a room connects to the Hub.
- `docs/HANDOFF.md`: decisions so far, open questions, and the backlog.

## What works today
- Sign-in through Cloudflare Access (signed token checked: key, audience, issuer, expiry).
- The family list: add people, make them admins, take them off. The admin from `.env` can never be locked out.
- The rooms: add your own rooms (each gets a key, shown once) and plugged-in ones (listed and linked).
- Keys: tick which rooms each family member can open. Admins can open everything.
- The front page: the rooms you have a key to.
- An API the rooms call with their key: is this person allowed in, which rooms can they see, and "I'm up, on version X".

## Setting it up on the NAS

1. **Cloudflare tunnel:** in Zero Trust → Networks → Tunnels, on the tunnel Library already uses, add a public hostname
   `hub.mackenzie.house` → `http://localhost:8686` (Library's `cloudflared` runs with host networking, so it reaches the
   Hub the way the NAS itself does).
2. **Cloudflare Access:** Zero Trust → Access → Applications → add a self-hosted app for `hub.mackenzie.house` with a
   policy allowing the family's emails. Copy its **Application Audience (AUD) tag**.
3. **On the NAS:**
   ```sh
   cd /volume1/docker
   git clone https://github.com/nickmackenzie1/lifesuite-hub.git hub
   cd hub
   cp .env.example .env   # fill in CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, ADMIN_EMAIL (and GITHUB_TOKEN for private repos)
   sh deploy.sh --force
   ```
4. **Keep it up to date:** Synology Task Scheduler → a task as root every 5 minutes running
   `cd /volume1/docker/hub && sh deploy.sh`. It follows the `stable` branch (only versions that passed their tests) and
   puts the old version back if a new one won't start. The log is `data/deploy.log`.
5. Open `https://hub.mackenzie.house`, sign in, and add the family and the rooms under **Family & keys**.

## Working on it
Node 22.5 or newer, nothing to install. `npm test` runs the tests (a fake Cloudflare signs tokens; the real Hub checks
them). To click around on your own computer: `set HUB_DEV_EMAIL=you@example.com` (Windows) then `npm start`, and open
http://localhost:8686. Run `npm run bump` before every push.
