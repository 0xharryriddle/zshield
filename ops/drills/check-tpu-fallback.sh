#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./common.sh
source "${SCRIPT_DIR}/common.sh"

print_header "Relay Status"
STATUS_JSON="$(fetch_json /status)"
TPU_CONFIGURED="$(printf '%s' "$STATUS_JSON" | json_try_get 'data.tpu_configured')"
VALIDATOR_RPC_CONFIGURED="$(printf '%s' "$STATUS_JSON" | json_try_get 'data.validator_rpc_configured')"
PRIVATE_LANE_CONFIGURED="$(printf '%s' "$STATUS_JSON" | json_try_get 'data.private_lane_configured')"
printf 'tpu_configured=%s\n' "${TPU_CONFIGURED:-false}"
printf 'validator_rpc_configured=%s\n' "${VALIDATOR_RPC_CONFIGURED:-false}"
printf 'private_lane_configured=%s\n' "${PRIVATE_LANE_CONFIGURED:-false}"

print_header "Recent Receipts"
RECEIPTS_JSON="$(fetch_json /receipts)"
printf '%s\n' "$(printf '%s' "$RECEIPTS_JSON" | json_try_get 'data.slice(0, 10)')"

TPU_FAILURES="$(printf '%s' "$RECEIPTS_JSON" | json_try_get 'data.filter((receipt) => receipt.lane === "tpu" && receipt.status === "failed").length')"
DOWNSTREAM_FALLBACKS="$(printf '%s' "$RECEIPTS_JSON" | json_try_get 'data.filter((receipt) => ["validator-rpc","private-lane","public-rpc"].includes(receipt.lane)).length')"

print_header "Assessment"
printf 'tpu_failed_receipts=%s\n' "${TPU_FAILURES:-0}"
printf 'downstream_fallback_receipts=%s\n' "${DOWNSTREAM_FALLBACKS:-0}"

if [[ "${TPU_FAILURES:-0}" -gt 0 && "${DOWNSTREAM_FALLBACKS:-0}" -eq 0 ]]; then
  printf 'result=warning: TPU failures detected without downstream fallback evidence\n'
  exit 1
fi

printf 'result=ok: TPU lane appears healthy or downstream fallback is visible\n'

