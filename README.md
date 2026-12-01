# LIFE SUITE hub

The hub for a family of self-hosted apps on the house Synology: who's in the family, which apps each person can open,
an app switcher, shared keys and notifications. Each app keeps its own data; the hub is the plumbing between them.

Everything comes in through Cloudflare Tunnel + Cloudflare Access.

- `CLAUDE.md`: the rules every app in the suite follows.
- `docs/DESIGN.md`: how every app looks and reads (open to contributions: change it in a pull request).
- `docs/HANDOFF.md`: decisions so far, open questions, and the backlog for the hub and the apps.

Nothing runs yet: the first backlog item is the server itself.
