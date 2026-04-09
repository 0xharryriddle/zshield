# ZShield SLO

## Alpha Targets

- relay availability: 99.0%
- protected submission success rate: 95%
- p95 relay API latency: < 1000ms
- reconcile freshness: < 120 seconds

## Beta Targets

- relay availability: 99.5%
- protected submission success rate: 97%
- p95 relay API latency: < 750ms
- finalized receipt ratio: > 90%

## Burn Indicators

- submit failure rate over 10 minutes
- pending receipt backlog
- reconcile freshness lag
- bundle failure spikes

## Current Limitation

These SLOs are documented targets. The repo has dashboards, alerts, and drills, but not a full hosted on-call process yet.
