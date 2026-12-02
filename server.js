'use strict';
/* The Hub for the House. Starts first; the rooms (apps) connect to it. See README.md and docs/HANDOFF.md. */
const http = require('http');
const C = require('./server/config');
const db = require('./server/db');
const access = require('./server/access');
const { handle } = require('./server/app');

if (C.PROD && !access.configured()) {
  console.error('The Hub needs CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD in .env before it will open. Nobody can get in without them.');
  process.exit(1);
}
if (access.devMode()) console.warn(`Development mode: every request is treated as ${C.DEV_EMAIL}. Never run this way on the NAS.`);
else if (!access.configured()) console.warn('Cloudflare Access isn’t configured: every visitor will be turned away.');

db.ensureAdmin(C.ADMIN_EMAIL);

const server = http.createServer((req, res) => { handle(req, res); });
server.headersTimeout = 20e3;
server.requestTimeout = 30e3;
server.listen(C.PORT, () => console.log(`The Hub is listening on port ${C.PORT}.`));
require('./server/updates').start();

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
