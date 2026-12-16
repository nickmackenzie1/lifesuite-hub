'use strict';
/* The Hub for the House. Starts first; the rooms (apps) connect to it. See README.md and docs/HANDOFF.md. */
const http = require('http');
const C = require('./server/config');
const db = require('./server/db');
const access = require('./server/access');
const oidc = require('./server/oidc');
const { handle } = require('./server/app');

if (C.PROD && !access.configured()) {
  console.error('The Hub needs OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and HUB_URL in .env (Pocket ID) before it will open. Nobody can get in without them.');
  process.exit(1);
}
if (access.devMode()) console.warn(`Development mode: every request is treated as ${C.DEV_EMAIL}. Never run this way on the NAS.`);
else if (!access.configured()) console.warn('Sign-in isn’t configured (OIDC_* in .env): every visitor will be turned away.');
else if (oidc.configured()) console.log(`Sign-in: Pocket ID at ${C.OIDC_ISSUER}, back to ${C.HUB_URL}/auth/callback.`);

db.ensureAdmin(C.ADMIN_EMAIL);

const server = http.createServer((req, res) => { handle(req, res); });
server.headersTimeout = 20e3;
server.requestTimeout = 30e3;
server.listen(C.PORT, () => console.log(`The Hub is listening on port ${C.PORT}.`));
require('./server/updates').start();
require('./server/builder').start();

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
