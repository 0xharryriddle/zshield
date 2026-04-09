#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

: "${ZSHIELD_RELAY_URL:=http://127.0.0.1:8080}"

if ! command -v k6 >/dev/null 2>&1; then
  printf 'k6 is not installed.\n' >&2
  printf 'Install k6, then rerun this script.\n' >&2
  exit 1
fi

exec k6 run \
  -e ZSHIELD_RELAY_URL="${ZSHIELD_RELAY_URL}" \
  "${ROOT_DIR}/ops/k6/relay-load.js"

