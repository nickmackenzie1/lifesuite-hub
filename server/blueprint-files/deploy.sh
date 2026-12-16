#!/bin/sh
# For a room on the NAS (on the TV box, Arcane pulls ghcr.io/__OWNER__/__ID__:stable instead and this isn't used).
# Keeps __NAME__ on the version the Hub says (Hub > Updates), or on `stable` when the Hub is away.
# Synology Task Scheduler, as root, every 5 minutes:  cd /volume1/docker/__ID__ && sh deploy.sh
# If a new version won't start, the old one is put back.
set -eu
cd "$(dirname "$0")"
LOG=data/deploy.log
mkdir -p data
envv() { grep -E "^$1=" .env 2>/dev/null | cut -d= -f2- | tr -d "\r"; }
HUB_URL=$(envv HUB_URL) || true
HUB_KEY=$(envv HUB_KEY) || true
say() { echo "$(date '+%F %T') $*" >> "$LOG"; }
dc() { if docker compose version >/dev/null 2>&1; then docker compose "$@"; else docker-compose "$@"; fi; }

# the House: ask the Hub which version to run; if the Hub is away, do what it said last time (or follow stable)
PLAN=$(wget -qO- --header="Authorization: Bearer $HUB_KEY" "$HUB_URL/api/app/update" 2>/dev/null) && echo "$PLAN" > data/hub-plan.json \
  || PLAN=$(cat data/hub-plan.json 2>/dev/null || echo '{"follow":"stable"}')
case "$PLAN" in
  *'"follow":"stay"'*) [ "${1:-}" = "--force" ] || exit 0; git fetch -q origin stable; TARGET=HEAD ;;
  *'"follow":"tag"'*) TAG=$(echo "$PLAN" | sed 's/.*"tag":"\([^"]*\)".*/\1/'); git fetch -q origin "refs/tags/$TAG:refs/tags/$TAG"; TARGET="refs/tags/$TAG" ;;
  *) git fetch -q origin stable; TARGET=origin/stable ;;
esac
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse "$TARGET^{commit}")
[ "$OLD" = "$NEW" ] && [ "${1:-}" != "--force" ] && exit 0

say "updating $(git rev-parse --short "$OLD") -> $(git rev-parse --short "$NEW")"
git reset -q --hard "$NEW"
chown -R 1000:1000 data 2>/dev/null || true

healthy() {
  i=0
  while [ $i -lt 30 ]; do
    wget -qO- "http://127.0.0.1:__PORT__/healthz" 2>/dev/null | grep -q ok && return 0
    i=$((i + 1)); sleep 2
  done
  return 1
}

if dc build -q >> "$LOG" 2>&1 && dc up -d >> "$LOG" 2>&1 && healthy; then
  say "running $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' public/version.json)"
else
  say "new version didn't start; putting $(git rev-parse --short "$OLD") back"
  git reset -q --hard "$OLD"
  dc build -q >> "$LOG" 2>&1 && dc up -d >> "$LOG" 2>&1 || say "the old version didn't start either: look at $LOG"
  exit 1
fi
