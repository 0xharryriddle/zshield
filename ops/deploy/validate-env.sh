#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-staging}"
ENV_FILE="${2:-ops/deploy/.env}"

if [[ ! -f "$ENV_FILE" ]]; then
  printf 'missing env file: %s\n' "$ENV_FILE" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

require_value() {
  local name="$1"
  local value="${!name:-}"
  if [[ -z "$value" ]]; then
    printf 'missing required env: %s\n' "$name" >&2
    exit 1
  fi
}

require_file() {
  local path="$1"
  if [[ ! -f "$path" ]]; then
    printf 'missing required file: %s\n' "$path" >&2
    exit 1
  fi
}

require_value ZSHIELD_RPC_URL
require_value ZSHIELD_EXECUTION_MODE
require_value ZSHIELD_JITO_URL
require_value ZSHIELD_TPU_WEBSOCKET_URL
require_value ZSHIELD_REGION
require_value ZSHIELD_FRONTEND_PROGRAM_ID
require_file ops/deploy/secrets/relay-keypair.json

case "$MODE" in
  staging)
    require_value ZSHIELD_PUBLIC_RELAY_URL
    require_value ZSHIELD_GRAFANA_ADMIN_USER
    require_value ZSHIELD_GRAFANA_ADMIN_PASSWORD
    ;;
  production|prod)
    require_value ZSHIELD_RELAY_AUTH_TOKEN
    require_value ZSHIELD_RELAY_ADMIN_TOKEN
    require_value ZSHIELD_PUBLIC_RELAY_URL
    require_value ZSHIELD_GRAFANA_ADMIN_USER
    require_value ZSHIELD_GRAFANA_ADMIN_PASSWORD
    require_value ZSHIELD_ALERTMANAGER_DEFAULT_WEBHOOK_URL
    require_value ZSHIELD_ALERTMANAGER_CRITICAL_WEBHOOK_URL
    ;;
  *)
    printf 'unsupported mode: %s\n' "$MODE" >&2
    exit 1
    ;;
esac

if [[ ! -f ops/deploy/generated/alertmanager.yml ]]; then
  printf 'missing rendered Alertmanager config: ops/deploy/generated/alertmanager.yml\n' >&2
  printf 'run: bun run ops:deploy:render-alertmanager\n' >&2
  exit 1
fi

printf 'deploy env looks valid for %s using %s\n' "$MODE" "$ENV_FILE"
