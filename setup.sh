#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -f .env ]; then
  cat > .env <<ENV
DATABASE_URL=postgres://postgres:dev@localhost:5432/postgres
ADMIN_TOKEN=$(openssl rand -hex 24)
MASTER_KEY=$(openssl rand -hex 32)
ANTHROPIC_API_KEY=
ENV
  echo "Created .env: add your ANTHROPIC_API_KEY"
fi
docker compose up -d --wait db
docker compose exec -T db psql -U postgres -c 'create database flowforge_test' 2>/dev/null || true
(cd engine && npm ci)
(cd web && npm ci && npm run build)
