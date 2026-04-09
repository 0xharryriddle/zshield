# ZShield Observability

## Endpoints

The relay exposes two metrics endpoints:

- `GET /metrics`: JSON snapshot for SDKs and operator UIs
- `GET /metrics/prometheus`: Prometheus text export for scraping

The Prometheus endpoint currently exports:

- `zshield_submit_attempts_total`
- `zshield_submit_accepted_total`
- `zshield_submit_rejected_total`
- `zshield_submit_rate_limited_total`
- `zshield_submit_failed_total`
- `zshield_receipt_confirmed_total`
- `zshield_receipt_finalized_total`
- `zshield_receipt_failed_total`
- `zshield_bundle_submitted_total`
- `zshield_bundle_finalized_total`
- `zshield_bundle_failed_total`
- `zshield_receipt_count`
- `zshield_pending_receipt_count`
- `zshield_last_submit_at_ms`
- `zshield_last_reconcile_at_ms`

## Prometheus Scrape Example

```yaml
scrape_configs:
  - job_name: zshield-relay
    metrics_path: /metrics/prometheus
    scrape_interval: 15s
    static_configs:
      - targets:
          - relay-us.example.com:8080
          - relay-eu.example.com:8080
          - relay-ap.example.com:8080
```

## Local Bring-Up

The repo now includes a local monitoring stack under `ops/monitoring/`.

1. Start the relay on `127.0.0.1:8080`.
2. Run `bun run ops:monitoring:up`.
3. Open Prometheus at `http://127.0.0.1:9090`.
4. Open Alertmanager at `http://127.0.0.1:9093`.
5. Open Grafana at `http://127.0.0.1:3001`.

Default Grafana credentials:

- username: `admin`
- password: `admin`

Compose maps `host.docker.internal` to the host gateway so Prometheus can scrape a relay process running outside the Compose stack.
The local Alertmanager config forwards alerts to example webhook endpoints on `host.docker.internal:18080`; replace those with your real alerting destinations in non-local environments.

## Alert Routing

The local stack now includes Alertmanager and Prometheus alert routing.

- Prometheus evaluates `ops/monitoring/prometheus/alerts.yml`
- Prometheus forwards firing alerts to `alertmanager:9093`
- Alertmanager reads `ops/monitoring/alertmanager/alertmanager.yml`
- default and critical alerts route to separate webhook endpoints

Useful commands:

- `bun run ops:monitoring:up`
- `bun run ops:monitoring:down`
- `bun run ops:monitoring:logs`
- `bun run ops:deploy:render-alertmanager`
- `bun run ops:drill:jito`
- `bun run ops:drill:tpu`
- `bun run ops:drill:backlog`

## Hosted Deployment Notes

For a real hosted environment:

1. replace the example Alertmanager webhook URLs with PagerDuty, Slack, email, or an internal alert fanout service
2. point Prometheus scrape targets at real relay hosts or service discovery
3. persist Prometheus and Alertmanager state on durable volumes
4. lock Grafana down instead of leaving anonymous viewer mode enabled
5. back the dashboards and alert rules with an actual on-call rotation

The repo also includes a self-hostable deployment stack under `ops/deploy/` that wires relay, frontend, Prometheus, Alertmanager, and Grafana together with one Compose file.
That deploy path now renders Alertmanager config from env-driven secrets before Compose validation or bring-up.
It also includes staging and production env overlays so monitoring exposure and public relay URLs can differ per environment.

## Suggested Alert Thresholds

Start simple. These are alpha and beta thresholds, not final production SLOs.

### Alpha

- submit failure rate:
  - alert if `increase(zshield_submit_failed_total[10m]) / clamp_min(increase(zshield_submit_attempts_total[10m]), 1) > 0.10`
- rate-limit spike:
  - alert if `increase(zshield_submit_rate_limited_total[5m]) > 25`
- receipt backlog:
  - alert if `zshield_pending_receipt_count > 50`
- bundle failure:
  - alert if `increase(zshield_bundle_failed_total[10m]) > 3`
- reconcile stall:
  - alert if `time() * 1000 - zshield_last_reconcile_at_ms > 120000`

### Beta

- submit failure rate:
  - alert if 15-minute failure rate exceeds 5%
- finalized receipt ratio:
  - alert if `increase(zshield_receipt_finalized_total[15m]) / clamp_min(increase(zshield_submit_accepted_total[15m]), 1) < 0.90`
- pending backlog:
  - alert if `zshield_pending_receipt_count > 200`
- no traffic:
  - alert if `time() * 1000 - zshield_last_submit_at_ms > 900000` during active trading windows

## Dashboard Panels

Minimum useful dashboard:

1. submit attempts vs accepted vs failed
2. rejected and rate-limited traffic
3. finalized vs failed receipts
4. bundle submitted vs finalized vs failed
5. pending receipt backlog
6. last submit and last reconcile freshness

## Operational Interpretation

- high `submit_rejected_total`:
  - malformed SDK traffic
  - auth mismatch
  - request/intent contract drift

- high `submit_rate_limited_total`:
  - abusive client
  - bursty integration
  - thresholds too low for current volume

- high `bundle_failed_total`:
  - Jito outage
  - malformed signed transactions
  - stale/invalid blockhash in builder path

- high `pending_receipt_count`:
  - slow reconciliation
  - RPC status lag
  - lane outage or partial relay failure

## Current Gaps

- no OpenTelemetry export yet
- no tracing spans or request correlation IDs yet
- no per-venue or per-lane labels yet
- no latency histograms yet
- hosted alert destinations still need environment-specific secrets and ownership
