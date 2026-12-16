# __NAME__

__ABOUT__ A room in the House, made from the Hub's Blueprint.

## Run it on your computer
Node 22.5 or newer, nothing to install.
```
set DEV_EMAIL=you@example.com
npm start
```
Then open http://localhost:__PORT__. `npm test` runs the tests. Run `npm run bump` before every push.

## Put it in the House
The Hub's **Add a room** page made this and showed the same steps with your values filled in.
1. **GitHub:** make an empty private repo `__OWNER__/__ID__` and push this folder to it. The first push runs the tests
   and publishes `ghcr.io/__OWNER__/__ID__:stable`.
2. **Pocket ID:** Administration → OIDC Clients → Add: name `__NAME__`, callback
   `https://__HOST__/auth/callback`. Copy the client ID and secret.
3. **Caddy on the TV box:** add `__HOST__` → `__TARGET__` to `~/caddy/Caddyfile`, then `podman restart caddy`.
4. **Run it:** __RUN_STEP__
5. Open https://__HOST__ and sign in with your passkey.

## What's in here
- `server/oidc.js`: sign-in with Pocket ID (the Hub's own module).
- `server/hub.js`: asks the Hub who has a key, the room switcher and shared keys; remembers answers for when it's away.
- `server/ai.js`: AI through the Hub's Switchboard, or Ollama directly when the Hub is away.
- `server/notify.js`: a quiet ntfy nudge.
- `public/room.css`: the House look.
