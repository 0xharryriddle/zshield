# ZShield Protocol Review

This document compares the current `zshield` repo against the stronger plan artifacts in `hermes-research/zcash` and proposes the upgrades needed for a credible production launch.

## Executive Summary

The Hermes plans are directionally right about the market opportunity and the need for private orderflow on Solana. The current repo is not close to that bar yet.

The most important correction is category definition:

- `hermes-research/zcash` mixes two ideas: Solana private orderflow and a larger Zcash-powered privacy/compliance stack.
- `zshield` should launch as the first one.
- The second one can become a later expansion once the core orderflow network has users, partners, and operational credibility.

## What To Keep

- Solana as the initial chain
- Jupiter as the first distribution wedge
- Jito and validator partnerships as the execution wedge
- a commit/reveal style protocol for pre-trade privacy
- a proof-friendly architecture that can later absorb stronger cryptography

## What To Change

### 1. Change the product claim

Current wording implies transaction privacy.

That is not what the system can deliver on Solana today. Once a swap executes on-chain, the route, amounts, and resulting balances become visible. The real v1 value is **pre-trade intent privacy** and **MEV-resistant execution**, not full lifecycle privacy.

### 2. Stop treating the current ZK circuit as the core trust anchor

The current circuit tries to prove:
- balance sufficiency
- slippage bounds
- commitment correctness

That is the wrong v1 abstraction.

Recommended v1 proof or signed-intent semantics:
- bind a user to an order commitment
- bind the commitment to `max_input`, `min_output`, `expiry_slot`, and `route_hash`
- enforce single use via nullifier or commitment status
- let relay simulation and final transaction execution enforce account balance and token state

On Solana, "private balance proof" is not the hard part of the product. Reliable private submission is.

### 3. Do not ship an on-chain commitment registry unless it does real work

An on-chain commitment is only worth the latency and leakage if it provides at least one of these:
- replay protection
- expiry enforcement
- relay accountability
- fee settlement
- later proof verification

If it is just a public hash plus placeholder proof-length checks, it leaks timing and adds complexity without meaningful security.

### 4. Narrow the launch wedge

Recommended order:
- Jupiter swaps first
- treasury and agent orderflow second
- Pump.fun protection third

Pump.fun is attractive for narrative, but it is not the cleanest first integration. The edge cases and abuse profile are worse than Jupiter.

### 5. Defer the Zcash compliance narrative

The Hermes materials also explore Zcash shielding, provenance, and ZK-KYC style compliance. That is potentially interesting, but it is a different product surface.

Recommended sequence:
- v1: private orderflow for Solana
- v1.5: relay attestations, validator lanes, measurable fill quality
- v2: Zcash-linked privacy attestations or institutional compliance extensions

## Concrete Findings In This Repo

### Protocol / Program

- `programs/zshield/src/lib.rs` does not verify proofs. It only checks proof length.
- `mark_executed` is permissionless and not tied to execution evidence.
- `reveal_swap` stores a hash of `encrypted_tx` but does not bind it to a verifiable execution payload.
- there is no nullifier, replay protection, fee accounting, or evidence model for relay misbehavior.

### Relay

- `relay/src/main.rs` now exposes a live server, signed-intent admission path, Jito/native-TPU/public-RPC adapters, and execution receipts.
- the relay now enforces request authentication, rate limits, durable receipt snapshots, and JSON plus Prometheus-style edge metrics.
- the relay now tracks Jito bundle metadata and exposes it in stored receipts.
- `tpu` mode now attempts native TPU first, then direct validator RPC fanout, and still supports a configurable private-lane HTTP bridge for validator-partner routing.
- leader tracking logic is incomplete and should not be trusted for production routing.
- there is still no multi-region control plane.

### SDK

- `sdk/src/zshield.ts` now signs private order intents and can attach a signed Jupiter swap transaction when the wallet supports transaction signing.
- `sdk/src/commitment-manager.ts` encodes instructions manually and does not match actual Anchor discriminators or arguments.
- the commitment path is still not production-safe and should remain off the v1 hot path.
- the quote flow is not bound to route integrity or execution attestations.

### Circuits

- `circuits/swap_validity.circom` is not launch-grade.
- slippage logic compares input and output units without a price model.
- timestamp logic is a no-op.
- remote includes are unsuitable for deterministic builds.

### Tests

- relay unit coverage now exercises encryption, signature validation, receipt persistence, rate limiting, and metrics snapshots.
- SDK unit coverage now exercises relay status, receipt, and metrics mapping.
- a live SDK integration test boots the Rust relay, mocks Solana RPC plus Jupiter/Jito dependencies, and verifies receipt finalization under Bun.
- GitHub Actions CI now runs relay tests, SDK tests, the live integration harness, and the workspace build.
- current coverage is still not a basis for a security or production claim because there is no adversarial MEV simulation, load harness, or security review yet.

## Recommended Protocol Upgrade

## Launch Option A: Recommended

Ship a managed private orderflow network first.

Flow:
1. User requests quote.
2. Client creates signed order intent with `max_input`, `min_output`, `expiry_slot`, `route_hash`, and nonce.
3. Intent is encrypted to relay infrastructure.
4. Relay simulates the execution path.
5. Relay submits through Jito or validator-private path near execution.
6. Relay returns execution receipt and MEV-savings telemetry.

Benefits:
- fastest path to market
- real user value
- much smaller cryptography surface area
- honest positioning

Cost:
- more trust in relay operators than the long-term protocol target

## Launch Option B: Harder But More Defensible

Add a real commitment registry and proof verification.

Additions:
- nullifier registry
- expiry slot enforcement
- proof verification against audited verifying key
- relay bond or slashable accountability model
- execution attestation tied to commitment lifecycle

Benefits:
- stronger protocol integrity
- clearer path to decentralization

Cost:
- materially longer build and audit timeline

## Recommended Product Scope

### v1
- private Jupiter swaps
- managed relays in 3 regions
- Jito adapter plus at least one validator-private lane
- signed intents, route hashes, expiry windows, replay protection
- dashboard showing fill quality vs public execution baseline

### v1.5
- audited commitment registry
- relay attestations
- external partner integrations
- API product for wallets, bots, and treasuries

### v2
- deeper ZK commitments
- threshold encryption or TEE-backed decrypt path
- optional Zcash-linked provenance or compliance extensions

## Decision

The Hermes plans should upgrade this repo in one specific way:

- keep the market thesis
- keep the Solana wedge
- keep the partner strategy
- reduce protocol fantasy
- launch the narrow product first

That is the version of ZShield that can actually ship.
