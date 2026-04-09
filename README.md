# ZShield - Zcash Privacy Engine for Solana

Privacy-powered MEV protection for Solana transactions using ZK proofs.

## Problem
Solana users lose $720M/year to MEV extraction (sandwich attacks, front-running, sniping). Solana has no encrypted mempool or native privacy solution.

## Solution
ZShield encrypts Solana transaction intents using ZK proofs, routes through private relays, and executes without bots being able to front-run.

## Architecture
```
User -> ZK Proof Generation -> Commitment on Solana -> Private Relay -> Leader Execution
```

## Components
- **circuits/**: Circom ZK circuits for swap validity proofs
- **programs/zshield/**: Solana Anchor program for commitment verification
- **relay/**: Private relay network for leader-aware routing
- **sdk/**: TypeScript SDK for developers
- **frontend/**: Demo frontend

## Quick Start

### Prerequisites
- Node.js 18+
- Rust 1.70+
- Solana CLI 1.18+
- Anchor 0.30+

### Install
```bash
npm install
```

### Build
```bash
# Compile circuits
cd circuits && ./compile.sh

# Build Solana program
cd programs/zshield && anchor build

# Build relay
cd relay && cargo build --release

# Build SDK
cd sdk && npm run build
```

### Test
```bash
# Test circuits
cd circuits && npm test

# Test Solana program
cd programs/zshield && anchor test

# Test relay
cd relay && cargo test

# Test SDK
cd sdk && npm test
```

## How It Works

### 1. User Initiates Swap
User wants to swap SOL -> TOKEN on Jupiter/Pump.fun

### 2. ZK Proof Generation
ZShield generates a Groth16 proof that:
- User has sufficient balance
- Slippage is within limits
- Commitment hash is valid
WITHOUT revealing: pair, amount, direction

### 3. Commitment Submission
Commitment hash submitted to Solana (public but meaningless)

### 4. Private Relay
Encrypted transaction routed directly to leader via private relay

### 5. Fair Execution
Leader executes before bots can react - no sandwich, no front-running

## E2E Latency
- ZK proof generation: 1-3s
- Commitment submission: 0.4s
- Relay routing: 10-50ms
- Leader execution: 0.4s
- **Total: 2-5 seconds** (faster than normal swaps!)

## Revenue Model
- 0.05% fee on protected trades
- Users save 0.1-0.5% (MEV extraction cost)
- **Net savings: 0.05-0.45% per trade**

## License
MIT
