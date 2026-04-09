# ZShield Threat Model (v1)

## Trust Boundary

The v1 production trust boundary is the relay cluster. The Anchor program is not in the critical path.

## Trusted (v1)

- Relay operator: honest, available, policy-compliant
- Block engine / validator submission lane: follows submission protocol
- Client-side key handling: user manages own keypair

## Untrusted / Adversarial

- Public RPC nodes
- Searchers and sandwich bots monitoring public mempool edges
- Copy traders watching public transaction patterns
- Opportunistic mempool listeners

## What v1 Protects Against

- Public RPC observers seeing pre-trade intent
- Common searchers sandwiching visible pending transactions
- Latency arbitrage from visible route intent

## What v1 Does NOT Protect Against

- Malicious relay operator
- Colluding leaders or block engines
- Post-trade on-chain transparency after landing
- Wallet-level identity linkage across trades

## Attack Vectors

| Attack | Likelihood | Mitigation |
|---|---|---|
| Replay of signed intent | Medium | Nonce + expiry slot + replay guard in relay |
| Relay DoS | Medium | Rate limiting, drills, alerting, deploy validation |
| Auth token leak | Low | Rotation and env-scoped deployment overlays |
| Shared-secret mode in browser | Medium | Keep secret out of browser; use trusted-client mode only |
| Stale blockhash submission | Low | Expiry slot binding, fallback routing, receipt retries |
| Jito block-engine outage | Medium | Auto fallback to TPU, validator-RPC, and public-RPC |

## Deferred Security Work

- External audit of relay hot path
- Threat model enforcement in CI
- Per-session asymmetric encryption instead of shared-secret browser mode
- Multi-region relay trust minimization and control-plane hardening
