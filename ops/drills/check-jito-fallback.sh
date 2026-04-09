#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./common.sh
source "${SCRIPT_DIR}/common.sh"

print_header "Relay Status"
STATUS_JSON="$(fetch_json /status)"
printf '%s\n' "$STATUS_JSON"

MODE="$(printf '%s' "$STATUS_JSON" | json_try_get 'data.execution_mode')"
JITO_CONFIGURED="$(printf '%s' "$STATUS_JSON" | json_try_get 'data.jito_configured')"
printf 'execution_mode=%s\n' "${MODE:-unknown}"
printf 'jito_configured=%s\n' "${JITO_CONFIGURED:-false}"

print_header "Bundle Metrics"
METRICS_JSON="$(fetch_json /metrics)"
printf 'bundle_submitted=%s\n' "$(printf '%s' "$METRICS_JSON" | json_try_get 'data.bundle_submitted ?? 0')"
printf 'bundle_failed=%s\n' "$(printf '%s' "$METRICS_JSON" | json_try_get 'data.bundle_failed ?? 0')"
printf 'submit_failed=%s\n' "$(printf '%s' "$METRICS_JSON" | json_try_get 'data.submit_failed ?? 0')"

print_header "Recent Receipts"
RECEIPTS_JSON="$(fetch_json /receipts)"
printf '%s\n' "$(printf '%s' "$RECEIPTS_JSON" | json_try_get 'data.slice(0, 5)')"

FAILED_BUNDLES="$(printf '%s' "$RECEIPTS_JSON" | json_try_get 'data.filter((receipt) => receipt.bundle_status === "failed" || (receipt.lane === "jito-bundle" && receipt.status === "failed")).length')"
FALLBACK_RECEIPTS="$(printf '%s' "$RECEIPTS_JSON" | json_try_get 'data.filter((receipt) => ["tpu","validator-rpc","private-lane","public-rpc"].includes(receipt.lane)).length')"

print_header "Assessment"
printf 'failed_bundle_receipts=%s\n' "${FAILED_BUNDLES:-0}"
printf 'fallback_lane_receipts=%s\n' "${FALLBACK_RECEIPTS:-0}"

if [[ "${FAILED_BUNDLES:-0}" -gt 0 && "${FALLBACK_RECEIPTS:-0}" -eq 0 ]]; then
  printf 'result=warning: bundle failures detected without observed fallback receipts\n'
  exit 1
fi

printf 'result=ok: Jito path appears healthy or fallback lanes are active\n'

