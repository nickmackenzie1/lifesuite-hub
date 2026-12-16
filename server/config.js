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
  // Sign-in with Pocket ID (OpenID Connect): the provider's address, and this Hub's client from Pocket ID's OIDC Clients page
  OIDC_ISSUER: String(env.OIDC_ISSUER || '').trim().replace(/\/+$/, ''),
  OIDC_CLIENT_ID: String(env.OIDC_CLIENT_ID || '').trim(),
  OIDC_CLIENT_SECRET: String(env.OIDC_CLIENT_SECRET || '').trim(),
  // the Hub's own address as people type it (https://hub.mackenzie.house); the sign-in comes back to <HUB_URL>/auth/callback
  HUB_URL: String(env.HUB_URL || '').trim().replace(/\/+$/, ''),
  // how long a Hub sign-in lasts before Pocket ID is asked again (it is quick with a passkey)
  SESSION_DAYS: Math.min(Math.max(+env.HUB_SESSION_DAYS || 30, 1), 90),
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
