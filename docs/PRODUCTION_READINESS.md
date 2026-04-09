# ZShield Production Readiness

## Bottom Line

`zshield` is not production-ready today.

The fastest credible path is:
- strip the public claim down to private orderflow
- ship an invite-only managed beta
- prove measurable MEV reduction
- only then turn the protocol pieces into stronger trust-minimized infrastructure

## Current Readiness Assessment

| Area | Status | Notes |
|------|--------|------|
| Product definition | Yellow | strong market thesis, overstated privacy claim |
| Solana program | Red | placeholder verification and weak lifecycle controls |
| Relay network | Yellow | live ingress, replay protection, Jito/native-TPU/public-RPC/direct validator-RPC/private-lane adapters, durable receipts, stale-submission fallback retries, key-rotation hot reload, admin pause/resume, rate limits, and metrics; still no multi-region control plane |
| SDK | Yellow | signed intents, transaction signing, relay metrics/status/receipts, bundle metadata, relay failover, and optional commitment anchoring when the signer exposes a legacy transaction hook |
| Frontend | Yellow | live wallet demo plus a public `/status` page with relay health, region, admin state, execution-quality SLO widget, and bundle/receipt pipeline visibility; still a showcase, not a full operator console |
| Testing | Yellow | relay unit tests, SDK unit tests, live relay integration harness, guarded adversarial/devnet harnesses, load-test assets, and GitHub Actions CI; still no sustained shadow-traffic soak |
| Security | Yellow | threat model, incident response, audit-prep doc, constant-time auth comparison, cargo/bun audit workflows, and secret scan gates exist; still no external audit |
| Operations | Yellow | runbooks, SLO docs, local Prometheus/Alertmanager/Grafana assets, staged deploy overlays, fault-injection drills, load-test entrypoints, and a public status surface exist; still no hosted alerting ownership or real on-call process |
| Launch messaging | Yellow | big opportunity, needs tighter wording |

## Hard Blockers

### Protocol
- real commitment lifecycle is not implemented
- no execution evidence model
- no audited verifier or proving-key management

### Relay
- no multi-region coordination
- no external metrics sink, alerting, or abuse dashboards
- native TPU exists, but it still needs production soak time and partner validation under real traffic

### SDK / Client
- route integrity is still not anchored beyond the current route hash
- managed encryption exists, but browser clients should not rely on shared-secret mode

### Testing
- no always-on devnet or mainnet-shadow test environment
- no sustained adversarial MEV simulation in CI against a deterministic Solana sandbox
- no production load-test data or soak report
- no performance or chaos validation in CI

### Launch / Ops
- no pager or on-call ownership
- no production KPI review cadence
- runbooks and local alerts exist, but they are not yet exercised by a real on-call rotation

## Recommended Milestones

## Milestone 0: Honest Repo Reset

Time: 2-3 days

Deliverables:
- correct docs and public claims
- define v1 scope and non-goals
- choose Launch Option A or B
- add CI skeleton and package manager normalization

Exit criteria:
- every public doc says the same thing
- no production claim remains unsupported

## Milestone 1: Invite-Only Alpha

Time: 2-3 weeks

Deliverables:
- Jupiter-only private orderflow path
- signed intent format
- managed relay ingress with auth and rate limits
- Jito submission adapter
- execution receipts and telemetry
- basic dashboard for land rate, latency, and price improvement

Exit criteria:
- 20-50 internal or partner users
- successful protected swaps on devnet and limited mainnet traffic
- measurable before/after execution comparison

## Milestone 2: Public Beta

Time: 3-4 weeks

Deliverables:
- 3-region relay deployment
- failover routing
- validator-private lane or second execution venue
- kill switch and incident response
- external-facing status page hardening
- fee model and billing hooks

Exit criteria:
- 95%+ successful submission rate on supported flow
- p95 end-to-end latency target defined and measured
- production alerting and runbooks in place

## Milestone 3: Production Launch

Time: 4-6 weeks after beta hardening

Deliverables:
- third-party security review
- full replay protection
- commitment registry only if it now provides real security value
- post-trade analytics and customer reporting
- partner launch with Jupiter / wallet / infra ally

Exit criteria:
- audited critical path
- signed partner launch plan
- uptime and fill metrics stable for at least 2 weeks

## Launch Gates

Before calling this production, require all of the following:

- critical-path code reviewed and tested
- external audit or equivalent third-party review
- documented threat model
- auth, abuse prevention, key rotation, and kill switch
- incident response and rollback path
- live metrics for land rate, latency, failure reasons, and estimated savings
- explicit customer support path
- at least one real distribution partner

## Metrics That Matter

### Product
- protected volume per day
- active wallets per week
- repeat usage rate
- supported venues and partners

### Execution
- submission success rate
- landed-in-target-window rate
- p50 / p95 end-to-end latency
- failed simulation rate
- reverted or dropped transaction rate

### Value
- estimated price improvement vs public path
- MEV-loss avoided estimate
- fee capture
- user-reported trust and willingness to reuse

## Team Needed

Minimum serious team:
- 1 Solana engineer
- 1 backend / relay engineer
- 1 product-minded fullstack engineer
- 1 advisor or contractor for protocol security / ZK review

## Budget Reality

The Hermes estimate of roughly `$90k` for a 10-week build is directionally plausible for a focused MVP, but not for a fully productionized network with audits, 24/7 operations, and partner BD. Plan a second budget line for:
- audits
- partner integrations
- infra and observability
- launch content and community support

## Recommendation

Do not announce "mainnet privacy infrastructure" yet.

Announce one of these instead:
- invite-only alpha for private Solana orderflow
- MEV-resistant Jupiter execution beta
- protected execution network for Solana power users

Those are supportable soon. The bigger claim is not.
