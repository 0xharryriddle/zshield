# Test Workspace

## Scope
- Cross-component validation
- Protocol regression coverage
- Future end-to-end and fixture-driven tests

## Current State
- Relay coverage lives in Rust unit tests under `relay/`.
- SDK coverage includes fast unit tests plus a Bun-driven live integration harness.
- The integration harness boots the real relay binary and verifies receipt finalization end to end.
- GitHub Actions CI runs relay tests, SDK tests, integration checks, and workspace builds.

## Rules
- Prefer real protocol assertions over snapshot-heavy tests.
- Keep expensive integration harnesses opt-in and document how to run them.
- Keep Bun workspace commands current in test docs and helper instructions.
- Remaining gaps are adversarial MEV simulation and load/latency testing.
