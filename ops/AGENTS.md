# Ops Workspace

## Scope
- Local monitoring and operator bring-up assets
- Prometheus scrape and rule configuration
- Grafana provisioning and dashboards
- Self-hostable deployment stack assets
- Executable operator drill scripts

## Current State
- `ops/monitoring/` contains a local Docker Compose stack for Prometheus, Alertmanager, and Grafana.
- `ops/deploy/` contains a self-hostable Docker Compose stack for the relay, frontend, and monitoring services.
- `ops/deploy/` now renders Alertmanager receiver config from env-driven secrets before Compose validation.
- `ops/deploy/` now includes staging and production env examples, overlays, and bootstrap/validate scripts.
- `ops/drills/` contains executable checks for Jito fallback, TPU fallback, and receipt backlog conditions.
- `ops/drills/fault-injection.sh` is the unified drill entrypoint, and `ops/drills/load-test.sh` wraps the `k6` load harness.
- Prometheus scrapes the relay at `/metrics/prometheus` through `host.docker.internal:8080`.
- Alert rules cover submit failures, rate-limit spikes, backlog growth, bundle failures, reconcile stalls, traffic drought, and explicit SLO burn-style thresholds under `ops/monitoring/zshield-slo-alerts.yml`.
- Alertmanager routes default and critical alerts to example webhook endpoints that should be replaced per environment.
- Grafana auto-provisions a ZShield relay dashboard for submit, receipt, bundle, and freshness panels.

## Rules
- Keep metrics names aligned with the actual relay export in `relay/src/main.rs`.
- Treat these assets as local bring-up aids, not a replacement for hosted observability.
- Update `docs/OBSERVABILITY.md` and `docs/RUNBOOKS.md` when the monitoring assets or alerts change.

## Commands
- `bun run ops:monitoring:up`
- `bun run ops:monitoring:down`
- `bun run ops:monitoring:logs`
- `bun run ops:deploy:render-alertmanager`
- `bun run ops:deploy:config`
- `bun run ops:deploy:bootstrap:staging`
- `bun run ops:deploy:bootstrap:production`
- `bun run ops:deploy:validate:staging`
- `bun run ops:deploy:validate:production`
- `bun run ops:deploy:config:staging`
- `bun run ops:deploy:config:production`
- `bun run ops:drill:jito`
- `bun run ops:drill:tpu`
- `bun run ops:drill:backlog`
- `bun run ops:load-test`
