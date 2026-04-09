# ZShield Audit Preparation

## Scope

The v1 audit scope is the relay critical path, not the Anchor program.

Included:
- relay ingress authentication and request validation
- replay protection and nonce lifecycle
- managed payload decryption path
- execution lane routing and fallback logic
- receipt persistence, pruning, and retry handling
- admin kill switch
- shutdown flush and key-rotation path

Excluded:
- Anchor verifier and proof lifecycle
- frontend marketing site behavior
- business-development partner agreements

## Pre-Audit Checklist

- [ ] `cargo audit` returns clean or accepted with documented waivers
- [ ] `cargo test --manifest-path relay/Cargo.toml` passes cleanly
- [ ] `bun run test` and `bun run test:integration` pass cleanly
- [ ] threat model and incident response docs are reviewed
- [ ] auth tokens are managed separately for submit and admin paths
- [ ] no plaintext payloads or bearer tokens are written to logs
- [ ] replay TTL covers the maximum supported intent-expiry window with margin
- [ ] kill switch behavior is exercised in staging
- [ ] key rotation via `SIGHUP` is exercised in staging

## Notes

- Auth token verification uses a constant-time local comparison helper in the relay.
- The relay is the production trust boundary for v1.
- The Anchor program remains outside the production trust claim until it has a separate security review.

## Candidate Auditors

- OtterSec
- Zellic
- Trail of Bits
