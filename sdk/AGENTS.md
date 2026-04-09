# SDK Workspace

## Scope
- Signed intents
- Relay transport
- Jupiter quote and swap transaction building
- Integration tests against the live relay binary

## Current State
- Uses `bun` for package management and test/build entrypoints.
- Exposes relay status, metrics, receipt lookup, receipt listing, and bundle metadata.
- Supports relay failover and optional commitment anchoring when the signer exposes a legacy transaction path.
- Can build and sign Jupiter swap transactions when the signer supports versioned transaction signing.
- Includes unit tests plus a live integration harness that boots the Rust relay and mocks Solana RPC, Jupiter, and Jito.

## Rules
- Keep request/response contracts aligned with the Rust relay.
- Add regression tests when changing relay payload shape.
- Keep unit tests fast; put expensive end-to-end checks behind `test:integration`.
- Do not rely on hoisted dependencies; declare package-local deps explicitly for Bun.
- Browser clients should not depend on relay shared-secret encryption mode.

## Commands
- `bun test -- --runInBand`
- `bun run build`
- `bun run test:integration`
