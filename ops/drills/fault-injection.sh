#!/usr/bin/env bash
set -euo pipefail

DRILL="${1:-jito}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

printf '=== ZShield Fault Injection Drill: %s ===\n' "$DRILL"
printf 'This script is a guided drill orchestrator for the current relay surface.\n'

case "$DRILL" in
  jito)
    cat <<'EOF'
1. Point the relay at a degraded or blackhole Jito URL in staging.
2. Restart the relay.
3. Submit a protected swap through the frontend or SDK.
4. Verify fallback:
EOF
    bash "${SCRIPT_DIR}/check-jito-fallback.sh"
    ;;
  tpu)
    cat <<'EOF'
1. Override ZSHIELD_RELAY_TPU_WEBSOCKET_URL to an unreachable endpoint in staging.
2. Restart the relay.
3. Submit a protected swap through the frontend or SDK.
4. Verify fallback:
EOF
    bash "${SCRIPT_DIR}/check-tpu-fallback.sh"
    ;;
  backlog)
    cat <<'EOF'
1. Constrain relay CPU or pause Solana RPC connectivity in staging.
2. Drive protected swap traffic for several minutes.
3. Verify backlog growth and reconcile freshness:
EOF
    bash "${SCRIPT_DIR}/check-receipt-backlog.sh"
    ;;
  *)
    printf 'unknown drill: %s\n' "$DRILL" >&2
    printf 'available drills: jito, tpu, backlog\n' >&2
    exit 1
    ;;
esac

printf '\nDrill complete.\n'

