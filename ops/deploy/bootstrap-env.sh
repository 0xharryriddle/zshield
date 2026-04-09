#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-staging}"
TARGET_ENV="${2:-ops/deploy/.env}"

case "$MODE" in
  staging)
    SOURCE_ENV="ops/deploy/.env.staging.example"
    ;;
  production|prod)
    SOURCE_ENV="ops/deploy/.env.production.example"
    ;;
  *)
    printf 'unsupported mode: %s\n' "$MODE" >&2
    exit 1
    ;;
esac

if [[ -f "$TARGET_ENV" ]]; then
  printf 'env already exists: %s\n' "$TARGET_ENV"
else
  cp "$SOURCE_ENV" "$TARGET_ENV"
  printf 'created %s from %s\n' "$TARGET_ENV" "$SOURCE_ENV"
fi

mkdir -p ops/deploy/generated ops/deploy/secrets
touch ops/deploy/secrets/.gitkeep

if [[ ! -f ops/deploy/secrets/relay-keypair.json ]]; then
  printf 'missing relay keypair: ops/deploy/secrets/relay-keypair.json\n'
  printf 'next: place the relay keypair JSON there before deploy\n'
fi

printf 'next: edit %s, then run bun run ops:deploy:render-alertmanager and bun run ops:deploy:validate:%s\n' "$TARGET_ENV" "$MODE"

