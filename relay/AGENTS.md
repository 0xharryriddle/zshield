# Relay Workspace

## Scope
- HTTP admission path
- Execution adapters
- Receipt persistence
- Rate limiting, metrics, and operator-facing status

## Current State
- Exposes `/health`, `/status`, `/metrics`, `/metrics/prometheus`, `/submit`, `/receipt/:request_id`, `/receipts`, `/admin/pause`, and `/admin/resume`.
- Validates signed intents, supports managed payload decryption, and records durable receipt snapshots.
- Enforces nonce replay protection before admission and surfaces `region`, `paused`, and admin-config state through `/status`.
- Supports `auto`, `jito`, `public-rpc`, and `tpu` execution modes.
- `tpu` mode now attempts native TPU first, then validator-RPC fanout, then the private-lane bridge, then public RPC.
- Stores and reconciles Jito bundle metadata alongside transaction-signature status.
- Retries stale submitted receipts onto fallback lanes when an execution payload is retained.
- Supports SIGHUP-based relay identity hot reload and graceful shutdown receipt flushing.
- Has in-process rate limiting plus JSON and Prometheus-style edge metrics, but not a production metrics backend yet.

## Rules
- Preserve camelCase compatibility with SDK payloads.
- Keep receipt persistence durable and observable.
- Prefer explicit failure states over silent acceptance when execution cannot proceed.
- Keep auth, rate-limit, and metrics behavior reflected in tests when request shape changes.
- Be honest about what is still missing: no multi-region control plane, no hosted metrics backend, and no audit.

## Commands
- `cargo test`
- `cargo run -- --help`
