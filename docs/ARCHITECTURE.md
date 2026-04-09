# ZShield Architecture

## Overview

ZShield is a privacy-powered MEV protection system for Solana that uses ZK proofs to encrypt transaction intents before execution.

## Problem

Solana users lose $720M/year to MEV extraction:
- Sandwich attacks: $370-500M extracted
- Front-running: Large trades visible before execution
- Sniping: Pump.fun launches get bots first

Solana has NO encrypted mempool (unlike Aptos).

## Solution

ZShield uses a **ZK Commit-Reveal** approach:

1. **Commit**: User generates ZK proof that swap is valid (without revealing details)
2. **Reveal**: Encrypted transaction routed directly to leader via private relay
3. **Execute**: Leader processes before bots can react

## Components

### 1. ZK Circuit (`circuits/`)

Circom circuit that proves swap validity:
- Balance >= amountIn (sufficient funds)
- minAmountOut within slippage limits
- Commitment hash is valid

WITHOUT revealing:
- Trading pair
- Exact amount
- Direction (buy/sell)

Uses Groth16 for fast verification on Solana.

### 2. Solana Program (`programs/zshield/`)

Anchor program that:
- Stores commitment hashes on-chain
- Verifies ZK proofs using alt_bn128 syscalls
- Tracks commitment lifecycle (create -> reveal -> execute)

### 3. Private Relay (`relay/`)

Rust service that:
- Tracks Solana leader schedule
- Routes encrypted transactions directly to current leader
- Bypasses public RPCs to prevent interception

### 4. TypeScript SDK (`sdk/`)

Developer library that:
- Generates ZK proofs client-side
- Manages commitment lifecycle
- Integrates with Jupiter for swap routing

### 5. Frontend (`frontend/`)

Next.js demo that:
- Connects Solana wallet
- Provides private swap interface
- Shows MEV protection metrics

## Data Flow

```
User Wallet
    |
    v
SDK: Generate ZK Proof
    |
    v
SDK: Submit Commitment (on-chain)
    |
    v
SDK: Encrypt Transaction
    |
    v
Relay: Route to Leader
    |
    v
Solana Leader: Execute
    |
    v
User: Receives fair price
```

## Security Model

### Trust Assumptions
- ZK Proof System: Groth16 (battle-tested since 2016)
- Solana Program: Audited Anchor program
- Relay Network: Distributed, redundant (3+ nodes)
- Leader Honesty: Solana's consensus ensures valid execution

### Attack Vectors
| Attack | Mitigation |
|--------|-----------|
| Relay censorship | Multiple relays, fallback to public RPC |
| Leader collusion | ZK proof prevents invalid transactions |
| Proof forgery | Groth16 soundness guarantee |
| Timing attacks | Commitment hash prevents front-running |

## Performance

### E2E Latency
- ZK proof generation: 1-3s
- Commitment submission: 0.4s
- Relay routing: 10-50ms
- Leader execution: 0.4s
- **Total: 2-5 seconds**

### Throughput
- Theoretical: 1000+ swaps/second
- Practical: Limited by Solana block space

## Revenue Model

- Fee: 0.05% of protected trade value
- User savings: 0.1-0.5% (vs unprotected trades)
- **Net benefit: 0.05-0.45% per trade**

## Future Improvements

1. **Threshold Encryption**: Use distributed key generation for stronger privacy
2. **Jupiter Integration**: Native integration with Jupiter Ultra API
3. **Pump.fun Protection**: Specialized circuit for launch sniping prevention
4. **Cross-Chain**: Extend privacy to other chains via NEAR Intents
