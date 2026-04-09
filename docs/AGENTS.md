# Docs Workspace

## Scope
- Product positioning
- Architecture
- Production readiness
- Go-to-market and launch materials
- Showcase and operator-demo accuracy

## Rules
- Keep docs aligned with the actual implementation.
- Avoid claiming full privacy or Zcash-equivalent guarantees for the current repo.
- Update docs when relay, SDK, or frontend hot-path behavior changes.
- Reflect the Bun workspace commands, not old npm commands.
- Treat relay auth, rate limits, durable receipts, edge metrics, Jito bundle metadata, native TPU, the live integration harness, CI, the `/status` page, and the local monitoring stack as implemented.
- Keep remaining blockers explicit: no audit, no production observability sink or alert delivery backend, and no multi-region relay control plane.

## Primary Files
- `README.md`
- `docs/ARCHITECTURE.md`
- `docs/PROTOCOL_REVIEW.md`
- `docs/PRODUCTION_READINESS.md`
- `docs/GO_TO_MARKET.md`
- `docs/OBSERVABILITY.md`
- `docs/RUNBOOKS.md`
