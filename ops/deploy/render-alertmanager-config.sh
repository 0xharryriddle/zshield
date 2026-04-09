#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${1:-ops/deploy/.env.example}"
OUTPUT_FILE="${2:-ops/deploy/generated/alertmanager.yml}"

if [[ ! -f "$ENV_FILE" ]]; then
  printf 'missing env file: %s\n' "$ENV_FILE" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

mkdir -p "$(dirname "$OUTPUT_FILE")"

: "${ZSHIELD_ALERTMANAGER_RESOLVE_TIMEOUT:=5m}"
: "${ZSHIELD_ALERTMANAGER_DEFAULT_WEBHOOK_URL:=http://host.docker.internal:18080/alerts}"
: "${ZSHIELD_ALERTMANAGER_CRITICAL_WEBHOOK_URL:=http://host.docker.internal:18080/alerts/critical}"
: "${ZSHIELD_ALERTMANAGER_SLACK_API_URL:=}"
: "${ZSHIELD_ALERTMANAGER_SLACK_CHANNEL:=}"
: "${ZSHIELD_ALERTMANAGER_PAGERDUTY_ROUTING_KEY:=}"

{
  cat <<EOF
global:
  resolve_timeout: ${ZSHIELD_ALERTMANAGER_RESOLVE_TIMEOUT}

route:
  receiver: zshield-default
  group_by:
    - alertname
    - severity
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 2h
  routes:
    - matchers:
        - severity="critical"
      receiver: zshield-critical

receivers:
  - name: zshield-default
    webhook_configs:
      - url: ${ZSHIELD_ALERTMANAGER_DEFAULT_WEBHOOK_URL}
        send_resolved: true

  - name: zshield-critical
    webhook_configs:
      - url: ${ZSHIELD_ALERTMANAGER_CRITICAL_WEBHOOK_URL}
        send_resolved: true
EOF

  if [[ -n "${ZSHIELD_ALERTMANAGER_SLACK_API_URL}" && -n "${ZSHIELD_ALERTMANAGER_SLACK_CHANNEL}" ]]; then
    cat <<EOF
    slack_configs:
      - api_url: ${ZSHIELD_ALERTMANAGER_SLACK_API_URL}
        channel: ${ZSHIELD_ALERTMANAGER_SLACK_CHANNEL}
        send_resolved: true
        title: '[{{ .Status | toUpper }}] ZShield critical alert'
        text: '{{ range .Alerts }}{{ .Annotations.summary }}: {{ .Annotations.description }}{{ end }}'
EOF
  fi

  if [[ -n "${ZSHIELD_ALERTMANAGER_PAGERDUTY_ROUTING_KEY}" ]]; then
    cat <<EOF
    pagerduty_configs:
      - routing_key: ${ZSHIELD_ALERTMANAGER_PAGERDUTY_ROUTING_KEY}
        send_resolved: true
        description: '{{ range .Alerts }}{{ .Annotations.summary }}{{ end }}'
EOF
  fi
} > "$OUTPUT_FILE"

printf 'rendered %s from %s\n' "$OUTPUT_FILE" "$ENV_FILE"

