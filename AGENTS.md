# ZShield Workspace

## Purpose
- Build a credible private-orderflow and MEV-resistance product for Solana.
- Keep the repo honest about trust boundaries: relay and SDK are the v1 hot path, not the Anchor program.
- Treat the current product as a managed private-orderflow network, not "full privacy for Solana" and not a Zcash-equivalent system.

## Current Repo State
- JavaScript workspaces run on `bun`.
- The relay exposes signed-intent admission, replay protection, admin pause/resume, Jito/native-TPU/public-RPC/direct validator-RPC/private-lane execution adapters, durable receipts, bundle metadata, rate limits, `/metrics`, and `/metrics/prometheus`.
- The SDK signs intents, can build/sign Jupiter swap transactions, supports relay failover, and can optionally anchor commitments on-chain when the signer exposes a legacy transaction hook.
- The frontend is a real showcase path with Phantom-style wallet signing, relay health, metrics, receipt visibility, and a dedicated `/status` page with SLO-style execution-quality indicators.
- The repo includes a local Prometheus/Alertmanager/Grafana stack under `ops/monitoring/` and a self-hostable Compose deployment stack under `ops/deploy/`.
- The deploy stack now renders Alertmanager receiver config from env-driven secrets instead of relying on tracked production URLs.
- The deploy stack now has explicit staging and production overlays plus bootstrap/validate scripts.
- The repo includes executable operator drill scripts under `ops/drills/` for fallback and backlog checks.
- GitHub Actions CI validates relay tests, SDK tests, integration tests, and workspace builds.

## Current Priorities
- Add production observability sinks and alert routing beyond the repo-local Prometheus/Grafana stack.
- Keep native TPU, validator-RPC, private-lane, and public-RPC fallback behavior tested and documented together.
- Keep docs, demos, and messaging aligned with the actual implementation.
- Keep the Anchor program out of the marketed trust boundary until it has nullifiers, evidence, and real verification.

## Package Manager
- Use `bun` for JavaScript work in this repo.
- Prefer workspace-level commands from the repo root when possible.

## Key Commands
- `bun install`
- `bun run build`
- `bun run test`
- `bun run test:integration`
- `bun run test:adversarial`
- `bun run test:devnet`
- `bun run ops:monitoring:up`
- `bun run ops:monitoring:down`
- `bun run ops:load-test`
- `cargo test --manifest-path relay/Cargo.toml`

## Trust Model
- Browser/frontend must not hold relay shared secrets.
- Relay is the policy and execution boundary for v1.
- The Anchor program remains prototype-grade and should not be marketed as a production privacy primitive.
