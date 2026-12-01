#!/bin/sh
# Keeps the Hub on the NAS in step with the `stable` branch (versions that passed their tests).
# Run it from the Hub's folder on the NAS every few minutes (Synology Task Scheduler, as root):
#   cd /volume1/docker/hub && sh deploy.sh
# If a new version won't start, the old one is put back and keeps running.
set -eu
cd "$(dirname "$0")"
LOG=data/deploy.log
mkdir -p data
HUB_PORT=$(grep -E "^HUB_PORT=" .env 2>/dev/null | cut -d= -f2 | tr -d "\r") || true
say() { echo "$(date '+%F %T') $*" >> "$LOG"; }

dc() { if docker compose version >/dev/null 2>&1; then docker compose "$@"; else docker-compose "$@"; fi; }

git fetch -q origin stable
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse origin/stable)
[ "$OLD" = "$NEW" ] && [ "${1:-}" != "--force" ] && exit 0

say "updating $(git rev-parse --short "$OLD") -> $(git rev-parse --short "$NEW")"
git reset -q --hard "$NEW"
chown -R 1000:1000 data 2>/dev/null || true

healthy() {
  i=0
  while [ $i -lt 30 ]; do
    wget -qO- "http://127.0.0.1:${HUB_PORT:-8686}/healthz" 2>/dev/null | grep -q ok && return 0
    i=$((i + 1)); sleep 2
  done
  return 1
}

if dc build -q >> "$LOG" 2>&1 && dc up -d >> "$LOG" 2>&1 && healthy; then
  say "running $(node -p "require('./public/version.json').version" 2>/dev/null || git rev-parse --short HEAD)"
else
  say "new version didn't start; putting $(git rev-parse --short "$OLD") back"
  git reset -q --hard "$OLD"
  dc build -q >> "$LOG" 2>&1 && dc up -d >> "$LOG" 2>&1 || say "the old version didn't start either: look at $LOG"
  exit 1
fi
