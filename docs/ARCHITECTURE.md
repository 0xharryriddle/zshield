# ZShield Architecture

## Design Goal

ZShield should be built as a **private orderflow network for Solana**.

The design goal is not to hide all transaction details forever. The design goal is to keep a user's trade intent out of the public path until execution, so common Solana searchers cannot sandwich or front-run it.

## Scope Of v1

ZShield v1 protects against:
- public RPC observers
- common searchers watching public transaction flow
- latency arbitrage from visible pre-trade intent

ZShield v1 does **not** fully protect against:
- malicious relay operators
- colluding leaders or block engines
- post-trade on-chain transparency
- wallet-level identity linkage

This trust model has to be stated plainly in product, docs, and marketing.

## Recommended Production Architecture

```text
+--------------------------------------------------------------+
|                         ZShield Client                       |
|  quote binding | signed intent | local encryption | metrics  |
+---------------------------+----------------------------------+
                            |
                            v
+--------------------------------------------------------------+
|                    Relay Control Plane                        |
| auth | rate limits | policy | routing | telemetry | failover |
+---------------------------+----------------------------------+
                            |
        +-------------------+-------------------+
        |                   |                   |
        v                   v                   v
+---------------+   +---------------+   +---------------+
| Relay Node US |   | Relay Node EU |   | Relay Node AP |
| simulate tx   |   | simulate tx   |   | simulate tx   |
| encrypt store |   | encrypt store |   | encrypt store |
| route to lane |   | route to lane |   | route to lane |
+-------+-------+   +-------+-------+   +-------+-------+
        |                   |                   |
        +---------+---------+---------+---------+
                  |                   |
                  v                   v
        +-----------------+   +-------------------+
        | Jito / BE Lane  |   | Validator Private |
        | bundle adapter  |   | submission lane   |
        +-----------------+   +-------------------+
                  |                   |
                  +---------+---------+
                            |
                            v
                    +---------------+
                    | Solana Leader |
                    +---------------+
                            |
                            v
                    +---------------+
                    | Post-Trade    |
                    | settlement    |
                    | + telemetry   |
                    +---------------+
```

## Optional Protocol Layer

Once the relay path is real, add a commitment registry on-chain.

The registry should only exist if it enforces one or more of:
- replay protection
- single-use nullifiers
- expiry windows
- fee settlement
- later proof verification
- relay accountability or bond settlement

If those are absent, the registry should stay out of the hot path.

## Order Intent Model

A launch-grade order intent should bind:
- `user_pubkey`
- `input_mint`
- `output_mint`
- `max_input_amount`
- `min_output_amount`
- `expiry_slot`
- `route_hash`
- `nonce`
- optional `relay_policy`

This can be represented as:

```text
intent_hash = H(
  user_pubkey,
  input_mint,
  output_mint,
  max_input_amount,
  min_output_amount,
  expiry_slot,
  route_hash,
  nonce
)
```

That hash is what should be signed, committed, and tracked.

## Why This Is Better Than The Current Circuit

The current repo tries to prove balance and slippage in a standalone circuit. That is not the right launch boundary.

Better split:
- cryptography binds intent integrity and optional hidden route commitment
- transaction simulation checks balance, account existence, and execution feasibility
- on-chain settlement enforces actual token movement

That split makes failures easier to reason about and reduces false confidence.

## Lifecycle

### 1. Quote
- client fetches quote from Jupiter or supported adapter
- client stores `route_hash` and expiry

### 2. Intent Creation
- client generates nonce
- client signs `intent_hash`
- client encrypts intent payload to relay infrastructure

### 3. Admission Control
- relay authenticates request
- relay simulates transaction path
- relay rejects malformed or stale intents early

### 4. Routing
- control plane chooses the best relay and submission lane
- relay schedules submission close to target slot window

### 5. Execution
- relay submits through Jito or validator-private path
- if execution fails, system records explicit failure reason

### 6. Settlement
- execution receipt is linked back to the intent
- client receives final status and estimated MEV savings

### 7. Telemetry
- store fill rate, latency, landed slot delta, revert rate, and estimated price improvement versus public baseline

## Trust Model

### Trusted For v1
- relay operator availability and policy correctness
- block-engine or validator lane integrity
- client-side key handling

### Untrusted / Adversarial
- public RPC nodes
- searchers and sandwich bots
- copy traders
- opportunistic mempool listeners on public edges

## Security Requirements Before Mainnet

- authenticated relay ingress
- encryption with key rotation
- replay protection
- explicit expiry windows
- rate limiting and abuse controls
- kill switch for routing failures
- full request and landing telemetry
- documented incident response path
- third-party review of any on-chain registry or proof verifier

## Recommended Rollout

### Alpha
- one managed relay cluster
- Jupiter only
- invite-only users
- no "full privacy" claims

### Beta
- 3 regions
- Jito adapter plus native TPU and one validator-private path, preferably direct validator RPC before any custom bridge
- public dashboard for fill quality and uptime
- fee switch off or minimal

### Production
- audit complete
- multi-lane execution
- SLOs and on-call
- replay protection and commitment lifecycle fully enforced
- measurable MEV savings from real production traffic

## Deferred Work

These can matter later, but they should not block the first useful launch:
- threshold encryption
- TEE attestation
- Zcash-linked provenance proofs
- institutional compliance mode
- Pump.fun specialized flow
- cross-chain shielding or unshielding
