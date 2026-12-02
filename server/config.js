'use strict';
/* Settings, all from the environment (.env on the NAS). */
const path = require('path');
const env = process.env;

// "mackenzie", "mackenzie.cloudflareaccess.com" or "https://mackenzie.cloudflareaccess.com" all mean the same team
function team(v) {
  v = String(v || '').trim().replace(/\/+$/, '');
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  return 'https://' + (v.includes('.') ? v : `${v}.cloudflareaccess.com`);
}

module.exports = {
  PORT: +env.PORT || 8686,
  DATA_DIR: env.DATA_DIR || path.join(__dirname, '..', 'data'),
  PUBLIC_DIR: path.join(__dirname, '..', 'public'),
  // Cloudflare Access: the team domain and this hub's application audience (AUD) tag; several AUDs may be comma-separated
  TEAM: team(env.CF_ACCESS_TEAM_DOMAIN),
  AUDS: String(env.CF_ACCESS_AUD || '').split(',').map(s => s.trim()).filter(Boolean),
  // where Cloudflare's signing keys are read from; only tests point this somewhere else
  CERTS_URL: env.CF_ACCESS_CERTS_URL || '',
  // the first admin: added (or made admin again) every time the hub starts, so nobody can lock the house out
  ADMIN_EMAIL: String(env.ADMIN_EMAIL || '').trim().toLowerCase(),
  // development only: with no Cloudflare settings, treat every request as this person (refused when NODE_ENV=production)
  DEV_EMAIL: String(env.HUB_DEV_EMAIL || '').trim().toLowerCase(),
  PROD: env.NODE_ENV === 'production',
  // reading the rooms' releases: a GitHub token is needed for private repos (or save one as the shared key GITHUB_TOKEN)
  GITHUB_TOKEN: String(env.GITHUB_TOKEN || '').trim(),
  // only tests point this somewhere else
  GITHUB_API: (env.GITHUB_API || 'https://api.github.com').replace(/\/+$/, ''),
};
