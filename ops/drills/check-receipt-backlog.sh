#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./common.sh
source "${SCRIPT_DIR}/common.sh"

print_header "Relay Metrics"
METRICS_JSON="$(fetch_json /metrics)"
PENDING="$(printf '%s' "$METRICS_JSON" | json_get 'data.pending_receipt_count ?? 0')"
TOTAL="$(printf '%s' "$METRICS_JSON" | json_get 'data.receipt_count ?? 0')"
LAST_RECONCILE="$(printf '%s' "$METRICS_JSON" | json_try_get 'data.last_reconcile_at_ms ?? 0')"
NOW_MS="$(( $(date +%s) * 1000 ))"
STALE_MS=$(( NOW_MS - ${LAST_RECONCILE:-0} ))
printf 'pending_receipts=%s\n' "$PENDING"
printf 'total_receipts=%s\n' "$TOTAL"
printf 'reconcile_staleness_ms=%s\n' "$STALE_MS"

print_header "Recent Pending Receipts"
RECEIPTS_JSON="$(fetch_json /receipts)"
printf '%s\n' "$(printf '%s' "$RECEIPTS_JSON" | json_try_get 'data.filter((receipt) => receipt.status === "submitted").slice(0, 5)')"

if [[ "$PENDING" -gt 50 ]]; then
  printf 'result=warning: pending receipt backlog exceeds alpha threshold\n'
  exit 1
fi

if [[ "$STALE_MS" -gt 120000 ]]; then
  printf 'result=warning: reconcile freshness is stale\n'
  exit 1
fi

printf 'result=ok: receipt backlog is within threshold\n'
