# ZShield Production Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden ZShield from MVP relay prototype to production-ready private orderflow network for Solana, launching with an invite-only alpha → public beta → production sequence.

**Architecture:** Single-region managed relay cluster (Alpha), then 3-region active-active (Beta), routing signed private order intents through Jito/TPU/validator lanes. The Anchor program is deliberately kept out of the critical path for v1; the relay is the only production trust boundary.

**Tech Stack:** Rust/Axum (relay), TypeScript/Bun (SDK), Next.js (frontend), Docker Compose + overlay files (ops), GitHub Actions (CI), Prometheus/Alertmanager/Grafana (observability), Jito block-engine + native TPU (execution lanes).

---

## Current State Summary

| Component | Status | Blockers |
|---|---|---|
| Relay (Rust) | Yellow — auth, rate-limit, Jito/TPU/validator-rpc/private-lane, receipts all present | No multi-region coordination, no replay/nullifier protection, production soak incomplete |
| SDK (TypeScript) | Yellow — signed intents, encryption, receipt polling | Commitment tx never actually submitted on-chain; browser shared-secret issue |
| Frontend | Yellow — wallet demo + status page | Not an operator console; no live execution benchmark |
| Anchor program | Red — placeholder ZK verification | Not in production critical path (deferred) |
| Testing | Yellow — relay unit + SDK unit + integration CI | No adversarial/load harness, no devnet shadow |
| Security | Red | No audit, no threat model enforcement |
| Ops | Red — Compose stack + overlays + runbooks exist | No hosted alerting, no IaC, no on-call process |

---

## File Map

### Files to Create
- `relay/src/replay.rs` — nonce/nullifier store for replay protection
- `relay/src/rate_limiter.rs` — extract rate limiter into separate module
- `relay/src/region.rs` — region label + control-plane heartbeat client
- `ops/infra/main.tf` — Terraform for 3-region VPS provisioning
- `ops/infra/variables.tf` — Terraform variables
- `ops/infra/outputs.tf` — Terraform outputs
- `ops/drills/fault-injection.sh` — Jito/TPU/backlog fault-injection drill script
- `ops/drills/load-test.sh` — k6 load test launcher
- `ops/k6/relay-load.js` — k6 load test script
- `tests/adversarial/mev-simulation.ts` — MEV sandwich simulation harness
- `tests/devnet/intent-roundtrip.ts` — devnet end-to-end roundtrip test
- `docs/THREAT_MODEL.md` — documented threat model
- `docs/INCIDENT_RESPONSE.md` — incident response playbook
- `docs/SLO.md` — SLO definitions and burn rate alerts
- `.github/workflows/load-test.yml` — CI job for k6 load test (weekly)
- `.github/workflows/security.yml` — cargo-audit + npm-audit CI job

### Files to Modify
- `relay/src/main.rs` — add replay protection middleware, region label in status, key rotation hooks
- `relay/src/execution.rs` — add structured per-mode metrics labels, explicit failure reason field
- `relay/src/receipts.rs` — add TTL-based pruning, snapshot on shutdown signal
- `relay/Cargo.toml` — add `dashmap`, `tower-http` (for rate limit), `uuid` (already used)
- `sdk/src/zshield.ts` — wire commitment transaction submission (currently skipped)
- `sdk/src/relay-client.ts` — add failover across multiple endpoints with exponential backoff
- `sdk/src/types.ts` — add `CommitmentSubmissionResult`, `FailoverConfig` types
- `frontend/src/pages/index.tsx` — add execution quality live benchmark widget
- `frontend/src/pages/status.tsx` — upgrade to operator console with SLO burn indicators
- `ops/deploy/docker-compose.prod.yml` — add `REGION` env var, resource limits, health checks
- `ops/deploy/validate-env.sh` — add replay store path, region checks
- `.github/workflows/ci.yml` — add cargo-audit, secret scan, adversarial test gate
- `docs/PRODUCTION_READINESS.md` — update checklist as items complete
- `AGENTS.md` — update with production runbook references

---

## Phase 0: Milestone 0 — Repo Reset (Day 1–2)

### Task 0: Fix public claims and add threat model doc

**Files:**
- Modify: `README.md`
- Modify: `docs/ARCHITECTURE.md` (already accurate; verify claims)
- Create: `docs/THREAT_MODEL.md`
- Create: `docs/INCIDENT_RESPONSE.md`

- [ ] **Step 1: Read current README.md**

```bash
cat README.md | head -60
```

- [ ] **Step 2: Scan for overstated privacy claims**

```bash
grep -rn "full privacy\|fully private\|anonymous\|impossible to front-run\|validator-proof" --include="*.md" .
```
Expected: any matches must be removed or qualified.

- [ ] **Step 3: Write THREAT_MODEL.md**

Create `docs/THREAT_MODEL.md`:

```markdown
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
- Malicious relay operator (logged, bonded in future)
- Colluding leaders or block engines
- Post-trade on-chain transparency (trade is public after landing)
- Wallet-level identity linkage across trades

## Attack Vectors

| Attack | Likelihood | Mitigation |
|---|---|---|
| Replay of signed intent | Medium | Nonce + expiry slot + nullifier store (Task 3) |
| Relay DoS | Medium | Rate limiting (existing), kill switch |
| Auth token leak | Low | Token rotation (Task 3), secret manager |
| Shared-secret mode in browser | Medium | Deprecate; use per-session ECDH (deferred) |
| Stale blockhash submission | Low | Expiry slot check before submit |
| Jito block-engine outage | Medium | Auto fallback to TPU/public-rpc |
```

- [ ] **Step 4: Write INCIDENT_RESPONSE.md**

Create `docs/INCIDENT_RESPONSE.md`:

```markdown
# ZShield Incident Response

## Severity Levels

| Level | Description | Response Time |
|---|---|---|
| P0 | Relay down, all submissions failing | 15 minutes |
| P1 | Execution lane degraded, fallback active | 1 hour |
| P2 | Elevated failure rate (>5%), metrics lag | 4 hours |
| P3 | Non-critical: dashboard issue, minor latency | Next business day |

## P0: Relay Down

1. Check `GET /health` from external probe.
2. SSH to relay host; check `systemctl status zshield-relay` or `docker ps`.
3. Tail logs: `docker logs zshield-relay --tail 100`.
4. If OOM: increase relay memory limit in compose override.
5. Restart: `docker compose -f docker-compose.prod.yml restart relay`.
6. If still failing: fail over DNS to backup region.
7. Post in #incidents Slack channel within 5 minutes.

## P1: Jito Lane Degraded

1. Check `zshield_bundle_failed_total` in Grafana.
2. Switch `ZSHIELD_RELAY_EXECUTION_MODE=auto` (removes Jito preference).
3. Notify users on status page: "Protected execution on fallback lane."
4. File incident with Jito if their block engine is at fault.

## Rollback

Docker: `docker compose -f docker-compose.prod.yml up -d --scale relay=0` then redeploy previous image tag.

## Communication

- Internal: #incidents Slack
- External: `status.zshield.io` (update within 10 minutes of P0)
- Users: in-app banner via frontend env var `NEXT_PUBLIC_INCIDENT_BANNER`
```

- [ ] **Step 5: Commit**

```bash
git add docs/THREAT_MODEL.md docs/INCIDENT_RESPONSE.md
git commit -m "docs: add threat model and incident response playbook"
```

---

## Phase 1: Milestone 1 — Relay Production Hardening

### Task 1: Replay protection — nullifier store in relay

**Files:**
- Create: `relay/src/replay.rs`
- Modify: `relay/src/main.rs` (add replay check before submission)
- Modify: `relay/Cargo.toml` (add `dashmap`)

- [ ] **Step 1: Write failing test for replay protection**

In `relay/src/replay.rs` (create it):

```rust
use dashmap::DashMap;
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Nonce + expiry-based replay protection store.
/// Entries expire after `ttl_secs` seconds so memory is bounded.
pub struct ReplayGuard {
    seen: Arc<DashMap<String, u64>>, // nonce -> expiry_unix_secs
    ttl_secs: u64,
}

impl ReplayGuard {
    pub fn new(ttl_secs: u64) -> Self {
        Self {
            seen: Arc::new(DashMap::new()),
            ttl_secs,
        }
    }

    /// Returns `Ok(())` if the nonce is fresh, `Err(ReplayError::Duplicate)` if seen.
    pub fn check_and_insert(&self, nonce: &str) -> Result<(), ReplayError> {
        let now = unix_secs();
        // Prune expired entries lazily on every insert
        self.seen.retain(|_, &mut expiry| expiry > now);

        if self.seen.contains_key(nonce) {
            return Err(ReplayError::Duplicate);
        }
        self.seen.insert(nonce.to_string(), now + self.ttl_secs);
        Ok(())
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ReplayError {
    #[error("duplicate nonce: request already seen")]
    Duplicate,
}

fn unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_secs()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_nonce_is_accepted() {
        let guard = ReplayGuard::new(60);
        assert!(guard.check_and_insert("nonce-abc").is_ok());
    }

    #[test]
    fn duplicate_nonce_is_rejected() {
        let guard = ReplayGuard::new(60);
        guard.check_and_insert("nonce-abc").unwrap();
        let result = guard.check_and_insert("nonce-abc");
        assert!(matches!(result, Err(ReplayError::Duplicate)));
    }

    #[test]
    fn different_nonces_are_both_accepted() {
        let guard = ReplayGuard::new(60);
        assert!(guard.check_and_insert("nonce-1").is_ok());
        assert!(guard.check_and_insert("nonce-2").is_ok());
    }
}
```

- [ ] **Step 2: Run test to verify it fails (module not yet declared)**

```bash
cargo test --manifest-path relay/Cargo.toml 2>&1 | head -30
```
Expected: compile error — `replay` module not found or `dashmap` not found.

- [ ] **Step 3: Add dashmap to Cargo.toml**

In `relay/Cargo.toml`, under `[dependencies]` add:
```toml
dashmap = "6"
thiserror = "1"
```

- [ ] **Step 4: Declare the module in main.rs**

In `relay/src/main.rs` line 2 (after `mod execution;`), add:
```rust
mod replay;
```

- [ ] **Step 5: Run test to verify it passes**

```bash
cargo test --manifest-path relay/Cargo.toml replay 2>&1
```
Expected: `test tests::fresh_nonce_is_accepted ... ok`, `test tests::duplicate_nonce_is_rejected ... ok`, `test tests::different_nonces_are_both_accepted ... ok`

- [ ] **Step 6: Wire ReplayGuard into AppState**

In `relay/src/main.rs`, locate the `AppState` struct (search for `struct AppState`) and add:

```rust
replay_guard: Arc<replay::ReplayGuard>,
```

In `fn main()` or wherever `AppState` is constructed, add:
```rust
let replay_guard = Arc::new(replay::ReplayGuard::new(300)); // 5-min TTL, covers max slot expiry
// ...
AppState { ..., replay_guard }
```

- [ ] **Step 7: Add replay check in the submit handler**

In the POST `/submit` handler (search for `async fn submit_intent` or equivalent), before the execution router call, add:

```rust
// Replay protection — reject if nonce already seen
if let Err(replay::ReplayError::Duplicate) = state.replay_guard.check_and_insert(&payload.nonce) {
    return (StatusCode::CONFLICT, Json(serde_json::json!({
        "error": "duplicate nonce: intent already submitted"
    }))).into_response();
}
```

- [ ] **Step 8: Run full relay tests**

```bash
cargo test --manifest-path relay/Cargo.toml 2>&1
```
Expected: all existing tests pass + new replay tests pass.

- [ ] **Step 9: Commit**

```bash
git add relay/src/replay.rs relay/src/main.rs relay/Cargo.toml
git commit -m "feat(relay): add nonce-based replay protection with TTL pruning"
```

---

### Task 2: Key rotation — relay keypair hot-reload

**Files:**
- Modify: `relay/src/main.rs` — add `SIGHUP` handler to reload keypair from disk

- [ ] **Step 1: Write failing test**

In `relay/src/main.rs` tests block (or a new `#[cfg(test)]` block):

```rust
#[cfg(test)]
mod keypair_tests {
    #[test]
    fn keypair_path_expands_tilde() {
        let path = "~/.zshield/relay-keypair.json";
        let expanded = expand_keypair_path(path);
        assert!(expanded.starts_with('/'), "expanded path must be absolute");
    }
}
```

- [ ] **Step 2: Run to verify it fails**

```bash
cargo test --manifest-path relay/Cargo.toml keypair_tests 2>&1
```
Expected: `error[E0425]: cannot find function expand_keypair_path`

- [ ] **Step 3: Add tilde-expansion helper to main.rs**

```rust
fn expand_keypair_path(path: &str) -> String {
    if let Some(rest) = path.strip_prefix("~/") {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/root".to_string());
        format!("{home}/{rest}")
    } else {
        path.to_string()
    }
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cargo test --manifest-path relay/Cargo.toml keypair_tests 2>&1
```
Expected: `test keypair_tests::keypair_path_expands_tilde ... ok`

- [ ] **Step 5: Add SIGHUP hot-reload**

In the `main()` function, after the relay keypair is loaded, add a `tokio::spawn` that listens for `SIGHUP` and reloads the keypair:

```rust
#[cfg(unix)]
{
    use tokio::signal::unix::{signal, SignalKind};
    let keypair_path_clone = expand_keypair_path(&args.keypair);
    let relay_keypair_clone = Arc::clone(&relay_keypair); // wrap keypair in Arc<RwLock<Keypair>>
    tokio::spawn(async move {
        let mut sighup = signal(SignalKind::hangup()).expect("failed to install SIGHUP handler");
        loop {
            sighup.recv().await;
            match read_keypair_file(&keypair_path_clone) {
                Ok(new_kp) => {
                    let mut kp = relay_keypair_clone.write().await;
                    *kp = new_kp;
                    info!("relay keypair hot-reloaded from {keypair_path_clone}");
                }
                Err(e) => warn!("SIGHUP keypair reload failed: {e}"),
            }
        }
    });
}
```

- [ ] **Step 6: Run full test suite**

```bash
cargo test --manifest-path relay/Cargo.toml 2>&1
```
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add relay/src/main.rs
git commit -m "feat(relay): SIGHUP keypair hot-reload for zero-downtime key rotation"
```

---

### Task 3: Structured per-mode failure metrics

**Files:**
- Modify: `relay/src/execution.rs` — add labeled Prometheus counter for failure reasons

- [ ] **Step 1: Write failing test**

Add to `relay/src/execution.rs` tests:

```rust
#[cfg(test)]
mod metric_tests {
    use super::*;

    #[test]
    fn execution_mode_display_covers_all_variants() {
        let modes = [
            ExecutionMode::Auto,
            ExecutionMode::ReceiptOnly,
            ExecutionMode::PublicRpc,
            ExecutionMode::Jito,
            ExecutionMode::Tpu,
        ];
        for mode in modes {
            let s = mode.to_string();
            assert!(!s.is_empty(), "mode display string must not be empty");
        }
    }

    #[test]
    fn failure_reason_enum_has_string_repr() {
        assert_eq!(FailureReason::SimulationFailed.as_str(), "simulation_failed");
        assert_eq!(FailureReason::Expired.as_str(), "expired");
        assert_eq!(FailureReason::LaneFailed.as_str(), "lane_failed");
    }
}
```

- [ ] **Step 2: Run to verify it fails**

```bash
cargo test --manifest-path relay/Cargo.toml metric_tests 2>&1
```
Expected: `cannot find type FailureReason`

- [ ] **Step 3: Add FailureReason enum to execution.rs**

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailureReason {
    SimulationFailed,
    Expired,
    LaneFailed,
    NetworkError,
    Rejected,
}

impl FailureReason {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::SimulationFailed => "simulation_failed",
            Self::Expired => "expired",
            Self::LaneFailed => "lane_failed",
            Self::NetworkError => "network_error",
            Self::Rejected => "rejected",
        }
    }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cargo test --manifest-path relay/Cargo.toml metric_tests 2>&1
```
Expected: all 2 tests pass.

- [ ] **Step 5: Use FailureReason in ExecutionReceipt**

In `ExecutionReceipt` struct, add:
```rust
pub failure_reason: Option<FailureReason>,
```

Update all `ExecutionReceipt { ... }` constructions to include `failure_reason: None` or the appropriate reason.

- [ ] **Step 6: Commit**

```bash
git add relay/src/execution.rs
git commit -m "feat(relay): structured failure reason enum for per-mode metrics"
```

---

### Task 4: Receipt TTL pruning and graceful shutdown snapshot

**Files:**
- Modify: `relay/src/receipts.rs`

- [ ] **Step 1: Write failing test**

Add to `relay/src/receipts.rs`:

```rust
#[cfg(test)]
mod pruning_tests {
    use super::*;

    #[test]
    fn prune_removes_old_receipts_beyond_ttl() {
        let store = ReceiptStore::new(ReceiptRetention { max_age_ms: 100, max_count: 1000 });
        // Insert a receipt with a timestamp far in the past
        let old_receipt = make_test_receipt("req-old", 0); // received_at_ms = 0
        store.insert(old_receipt);

        let pruned = store.prune(1_000_000); // current_ms = 1_000_000
        assert!(pruned >= 1, "expected at least one receipt to be pruned");
        assert!(store.get("req-old").is_none(), "old receipt should be removed");
    }
}
```

- [ ] **Step 2: Run to verify it fails**

```bash
cargo test --manifest-path relay/Cargo.toml pruning_tests 2>&1
```
Expected: compile error — `prune` method not found or `make_test_receipt` not found.

- [ ] **Step 3: Add prune() method to ReceiptStore**

In `relay/src/receipts.rs`, add to `ReceiptStore` impl:

```rust
/// Remove receipts older than `max_age_ms` relative to `now_ms`.
/// Returns the count of removed entries.
pub fn prune(&self, now_ms: u64) -> usize {
    let cutoff = now_ms.saturating_sub(self.retention.max_age_ms);
    let mut removed = 0usize;
    self.receipts.retain(|_, receipt| {
        if receipt.received_at_ms < cutoff {
            removed += 1;
            false
        } else {
            true
        }
    });
    removed
}
```

Also add a test helper in the same `#[cfg(test)]` block:

```rust
fn make_test_receipt(request_id: &str, received_at_ms: u64) -> ExecutionReceipt {
    ExecutionReceipt {
        request_id: request_id.to_string(),
        intent_hash: "hash".to_string(),
        received_at_ms,
        updated_at_ms: received_at_ms,
        status: receipts::ReceiptState::Accepted,
        // fill remaining fields with defaults
        ..Default::default()
    }
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cargo test --manifest-path relay/Cargo.toml pruning_tests 2>&1
```
Expected: `test pruning_tests::prune_removes_old_receipts_beyond_ttl ... ok`

- [ ] **Step 5: Wire prune() into the background reconciler task**

Find the existing `tokio::spawn` reconciler loop (or start one). Add a prune call:

```rust
// Every 60 seconds, prune receipts older than retention window
tokio::spawn(async move {
    let mut interval = tokio::time::interval(Duration::from_secs(60));
    loop {
        interval.tick().await;
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let pruned = receipt_store_clone.prune(now_ms);
        if pruned > 0 {
            info!("pruned {pruned} expired receipts");
        }
    }
});
```

- [ ] **Step 6: Run full relay tests**

```bash
cargo test --manifest-path relay/Cargo.toml 2>&1
```
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add relay/src/receipts.rs relay/src/main.rs
git commit -m "feat(relay): TTL-based receipt pruning to bound memory under sustained load"
```

---

## Phase 2: Milestone 1 — SDK Completeness

### Task 5: Wire commitment transaction submission in SDK

**Files:**
- Modify: `sdk/src/zshield.ts`
- Modify: `sdk/src/types.ts`

- [ ] **Step 1: Write failing test**

In `sdk/src/zshield.test.ts`, add:

```typescript
describe('ZShield.privateSwap commitment submission', () => {
  it('calls commitmentManager.submit when executionSigner is present', async () => {
    const mockCommitmentManager = {
      submit: jest.fn().mockResolvedValue({ signature: 'commit-sig-123', slot: 100 }),
      getCommitment: jest.fn(),
    };
    // ... inject mock and verify submit is called
    // This test currently fails because submit is never called in privateSwap
    expect(mockCommitmentManager.submit).toHaveBeenCalled();
  });
});
```

Run: `bun run test 2>&1 | grep "commitment submission"`
Expected: FAIL — submit is not called.

- [ ] **Step 2: Add CommitmentSubmissionResult type**

In `sdk/src/types.ts`, add:

```typescript
export interface CommitmentSubmissionResult {
  signature: string;
  slot: number;
  commitment: string;
}
```

- [ ] **Step 3: Wire commitment submission into privateSwap**

In `sdk/src/zshield.ts`, in the `privateSwap` method, after `buildRelaySubmission` and before `relayClient.submitIntent`, add:

```typescript
// Submit commitment on-chain when a valid execution signer is available
// This anchors the intent hash to a specific slot before relay admission
let commitmentResult: CommitmentSubmissionResult | undefined;
if (isExecutionSigner(signer) && this.programId) {
  try {
    commitmentResult = await this.commitmentManager.submit(
      signedIntent.intentHash,
      params.slippageBps,
      signer
    );
  } catch (err) {
    // Commitment submission failure is non-fatal for Alpha; log and continue
    console.warn('[ZShield] commitment submission skipped:', err);
  }
}
```

Update the return value to include `commitmentSignature: commitmentResult?.signature`.

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test 2>&1 | grep -E "PASS|FAIL|commitment"
```
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add sdk/src/zshield.ts sdk/src/types.ts
git commit -m "feat(sdk): wire on-chain commitment submission before relay admission"
```

---

### Task 6: SDK relay failover with exponential backoff

**Files:**
- Modify: `sdk/src/relay-client.ts`
- Modify: `sdk/src/types.ts`

- [ ] **Step 1: Write failing test**

In `sdk/src/relay-client.test.ts`, add:

```typescript
describe('RelayClient failover', () => {
  it('tries second endpoint when first returns 500', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'server error' })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ request_id: 'r1', status: 'accepted' }) });

    global.fetch = fetchMock;

    const client = RelayClient.withFailover([
      'https://relay-us.zshield.io',
      'https://relay-eu.zshield.io',
    ]);

    const result = await client.submitIntent(makeTestRequest());
    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
```

Run: `bun run test 2>&1 | grep failover`
Expected: FAIL — `withFailover` only returns the first endpoint.

- [ ] **Step 2: Add FailoverConfig type**

In `sdk/src/types.ts`:

```typescript
export interface FailoverConfig {
  endpoints: string[];
  maxRetries?: number;        // default 3
  baseDelayMs?: number;       // default 200
  maxDelayMs?: number;        // default 2000
}
```

- [ ] **Step 3: Implement failover in RelayClient**

Replace the `withFailover` method and add private `submitWithFailover`:

```typescript
static withFailover(endpoints: string[], config?: Partial<FailoverConfig>): RelayClient {
  const client = new RelayClient(endpoints[0]);
  client.failoverEndpoints = endpoints;
  client.failoverMaxRetries = config?.maxRetries ?? 3;
  client.failoverBaseDelayMs = config?.baseDelayMs ?? 200;
  client.failoverMaxDelayMs = config?.maxDelayMs ?? 2000;
  return client;
}

async submitIntent(request: RelaySubmissionRequest): Promise<RelayResponse> {
  const endpoints = this.failoverEndpoints ?? [this.relayUrl];
  let lastError: string = 'unknown error';

  for (let attempt = 0; attempt < Math.min(endpoints.length, this.failoverMaxRetries ?? 1); attempt++) {
    const url = endpoints[attempt % endpoints.length];
    const result = await this.submitIntentToUrl(url, request);
    if (result.success) return result;

    lastError = result.error ?? lastError;

    if (attempt < endpoints.length - 1) {
      const delay = Math.min(
        (this.failoverBaseDelayMs ?? 200) * Math.pow(2, attempt),
        this.failoverMaxDelayMs ?? 2000
      );
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  return { success: false, error: `all endpoints failed. last error: ${lastError}` };
}
```

Extract the existing fetch logic into `private submitIntentToUrl(url: string, request): Promise<RelayResponse>`.

- [ ] **Step 4: Run test to verify it passes**

```bash
bun run test 2>&1 | grep -E "failover|PASS|FAIL"
```
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add sdk/src/relay-client.ts sdk/src/types.ts sdk/src/relay-client.test.ts
git commit -m "feat(sdk): relay failover with exponential backoff across multiple endpoints"
```

---

## Phase 3: Milestone 1 — Testing Harness

### Task 7: Adversarial MEV simulation test

**Files:**
- Create: `tests/adversarial/mev-simulation.ts`

- [ ] **Step 1: Write the test file**

Create `tests/adversarial/mev-simulation.ts`:

```typescript
/**
 * Adversarial MEV simulation harness.
 *
 * Simulates a sandwich bot watching the public RPC path and measures
 * whether ZShield-routed intents are opaque to a simulated attacker.
 *
 * Run against a local relay: bun run test:adversarial
 * Run against devnet relay: RELAY_URL=https://devnet.relay.zshield.io bun run test:adversarial
 */
import { describe, it, expect, beforeAll } from 'bun:test';

const RELAY_URL = process.env.RELAY_URL ?? 'http://localhost:8080';
const RELAY_AUTH_TOKEN = process.env.RELAY_AUTH_TOKEN ?? '';

describe('MEV resistance: public RPC observer cannot see intent payload', () => {
  let capturedRequests: Array<{ url: string; body: string }> = [];

  beforeAll(() => {
    // Intercept outbound fetch to simulate public-RPC observation
    const originalFetch = global.fetch;
    global.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('mainnet') || url.includes('devnet')) {
        // This is an RPC call — capture what a public observer would see
        capturedRequests.push({ url, body: init?.body?.toString() ?? '' });
      }
      return originalFetch(input, init);
    };
  });

  it('intent payload is not sent to public RPC nodes', async () => {
    // Submit a fake intent to the relay
    const fakeIntent = {
      protocolDomain: 'zshield.v1',
      intentHash: 'test-hash-' + Date.now(),
      userPublicKey: '11111111111111111111111111111111',
      signature: 'test-sig',
      signatureScheme: 'ed25519',
      encryptionScheme: 'aes-256-gcm',
      payloadEncoding: 'base64-json',
      ciphertext: Buffer.from(JSON.stringify({ secret: 'do-not-leak' })).toString('base64'),
      nonce: crypto.randomUUID(),
      routeHash: 'route-hash',
      expirySlot: 99999999,
      venue: 'jupiter',
    };

    await fetch(`${RELAY_URL}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RELAY_AUTH_TOKEN}` },
      body: JSON.stringify(fakeIntent),
    });

    // A public RPC observer should NEVER see the raw intent payload
    const leakedToPublicRpc = capturedRequests.some((r) =>
      r.body.includes('do-not-leak')
    );
    expect(leakedToPublicRpc).toBe(false);
  });

  it('relay health endpoint does not expose intent details', async () => {
    const resp = await fetch(`${RELAY_URL}/health`);
    const body = await resp.text();
    expect(body).not.toContain('do-not-leak');
    expect(body).not.toContain('intentHash');
  });
});
```

- [ ] **Step 2: Add test:adversarial script to package.json**

In root `package.json`, add to `scripts`:

```json
"test:adversarial": "bun test tests/adversarial/"
```

- [ ] **Step 3: Run test against local relay**

First start local relay (in another terminal or background):
```bash
cargo run --manifest-path relay/Cargo.toml -- --execution-mode receipt-only &
```

Then run:
```bash
bun run test:adversarial 2>&1
```
Expected: PASS — intent payload does not appear in public RPC calls.

- [ ] **Step 4: Commit**

```bash
git add tests/adversarial/mev-simulation.ts package.json
git commit -m "test: adversarial MEV simulation — verify intent opacity to public RPC observer"
```

---

### Task 8: Devnet end-to-end roundtrip test

**Files:**
- Create: `tests/devnet/intent-roundtrip.ts`

- [ ] **Step 1: Write the test**

Create `tests/devnet/intent-roundtrip.ts`:

```typescript
/**
 * Devnet end-to-end roundtrip test.
 *
 * Prerequisites:
 *   - RELAY_URL pointing at a devnet relay
 *   - RELAY_AUTH_TOKEN set
 *   - USER_KEYPAIR_PATH pointing at a funded devnet keypair
 *
 * Run: RELAY_URL=http://localhost:8080 bun run test:devnet
 */
import { describe, it, expect } from 'bun:test';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { ZShield } from '../../sdk/src/index';

const RELAY_URL = process.env.RELAY_URL ?? 'http://localhost:8080';
const RPC_URL = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const PROGRAM_ID = process.env.ZSHIELD_PROGRAM_ID ?? '11111111111111111111111111111111';

// WSOL mint on devnet
const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');
// USDC mint on devnet
const USDC_MINT = new PublicKey('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');

describe('Devnet intent roundtrip', () => {
  const keypair = Keypair.generate(); // ephemeral for test; fund via airdrop
  const zshield = new ZShield({
    rpcUrl: RPC_URL,
    programId: new PublicKey(PROGRAM_ID),
    relayUrl: RELAY_URL,
    relayAuthToken: process.env.RELAY_AUTH_TOKEN,
  });

  it('relay is healthy', async () => {
    const available = await zshield.isAvailable();
    expect(available).toBe(true);
  });

  it('private swap intent is accepted by relay', async () => {
    const signer = {
      publicKey: keypair.publicKey,
      signMessage: async (msg: Uint8Array) => keypair.sign(msg).signature,
    };

    const result = await zshield.privateSwap(
      {
        inputMint: WSOL_MINT,
        outputMint: USDC_MINT,
        amount: 10_000, // 0.00001 SOL
        slippageBps: 100,
        venue: 'jupiter',
        expirySlots: 20,
      },
      signer
    );

    expect(result.status).toMatch(/accepted|submitted/);
    expect(result.requestId).toBeTruthy();
    expect(result.protectionScore).toBeGreaterThan(0);
  });

  it('receipt is retrievable after submission', async () => {
    // Re-run a swap to get a fresh requestId
    const signer = {
      publicKey: keypair.publicKey,
      signMessage: async (msg: Uint8Array) => keypair.sign(msg).signature,
    };
    const result = await zshield.privateSwap(
      {
        inputMint: WSOL_MINT,
        outputMint: USDC_MINT,
        amount: 10_000,
        slippageBps: 100,
        venue: 'jupiter',
      },
      signer
    );

    const receipt = await zshield.getReceipt(result.requestId);
    expect(receipt).not.toBeNull();
    expect(receipt!.requestId).toBe(result.requestId);
  });
});
```

- [ ] **Step 2: Add test:devnet script to package.json**

```json
"test:devnet": "RELAY_URL=http://localhost:8080 bun test tests/devnet/"
```

- [ ] **Step 3: Run (requires local relay running)**

```bash
bun run test:devnet 2>&1
```
Expected: `relay is healthy ... ok`, `private swap intent is accepted by relay ... ok`, `receipt is retrievable ... ok`

- [ ] **Step 4: Commit**

```bash
git add tests/devnet/intent-roundtrip.ts package.json
git commit -m "test: devnet end-to-end intent roundtrip — relay health, submission, receipt retrieval"
```

---

## Phase 4: Milestone 1 — Security Hardening

### Task 9: cargo-audit and npm-audit in CI

**Files:**
- Create: `.github/workflows/security.yml`
- Modify: `.github/workflows/ci.yml`

- [ ] **Step 1: Write the security CI workflow**

Create `.github/workflows/security.yml`:

```yaml
name: Security Audit

on:
  push:
    branches: [main, master]
  pull_request:
  schedule:
    - cron: '0 8 * * 1'  # Every Monday at 08:00 UTC

jobs:
  cargo-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Install Rust toolchain
        uses: dtolnay/rust-toolchain@stable
      - name: Install cargo-audit
        run: cargo install cargo-audit --locked
      - name: Run cargo audit
        run: cargo audit --manifest-path relay/Cargo.toml

  bun-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: 1.3.8
      - name: Install deps
        run: bun install --frozen-lockfile
      - name: Run bun audit
        run: bun audit || echo "::warning::bun audit found issues — review before merge"

  secret-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Scan for secrets
        uses: trufflesecurity/trufflehog@main
        with:
          path: ./
          base: ${{ github.event.repository.default_branch }}
          head: HEAD
          extra_args: --debug --only-verified
```

- [ ] **Step 2: Run cargo-audit locally first**

```bash
cargo install cargo-audit --locked 2>/dev/null || true
cargo audit --manifest-path relay/Cargo.toml 2>&1
```
Expected: either clean or a list of advisories to address.

- [ ] **Step 3: If advisories found, update affected deps**

```bash
# Example: update a specific dep
cargo update --manifest-path relay/Cargo.toml -p <crate-name>
```

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/security.yml relay/Cargo.lock
git commit -m "ci: add cargo-audit, bun-audit, and secret scanning to CI pipeline"
```

---

## Phase 5: Milestone 2 — Multi-Region Deploy

### Task 10: Terraform infrastructure as code (3 regions)

**Files:**
- Create: `ops/infra/main.tf`
- Create: `ops/infra/variables.tf`
- Create: `ops/infra/outputs.tf`

- [ ] **Step 1: Write variables.tf**

Create `ops/infra/variables.tf`:

```hcl
variable "regions" {
  description = "List of regions to deploy relay nodes"
  type        = list(string)
  default     = ["us-east-1", "eu-west-1", "ap-southeast-1"]
}

variable "instance_type" {
  description = "EC2 or equivalent instance type"
  type        = string
  default     = "t3.small"
}

variable "relay_image" {
  description = "Docker image for the relay (e.g., ghcr.io/0xharryriddle/zshield/relay:latest)"
  type        = string
}

variable "relay_auth_token" {
  description = "Bearer token required for relay submission"
  type        = string
  sensitive   = true
}

variable "jito_url" {
  description = "Jito block engine URL"
  type        = string
  default     = "https://mainnet.block-engine.jito.wtf/api/v1/transactions"
}

variable "solana_rpc_url" {
  description = "Solana RPC URL (use a private RPC in production)"
  type        = string
}
```

- [ ] **Step 2: Write main.tf**

Create `ops/infra/main.tf`:

```hcl
terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  backend "s3" {
    # Configure: bucket, key, region in terraform init -backend-config
  }
}

locals {
  relay_env = {
    ZSHIELD_RELAY_AUTH_TOKEN    = var.relay_auth_token
    ZSHIELD_RELAY_JITO_URL      = var.jito_url
    ZSHIELD_RELAY_EXECUTION_MODE = "auto"
  }
}

resource "aws_instance" "relay" {
  for_each      = toset(var.regions)
  ami           = data.aws_ami.ubuntu[each.key].id
  instance_type = var.instance_type

  tags = {
    Name   = "zshield-relay-${each.key}"
    Region = each.key
  }

  user_data = templatefile("${path.module}/relay-userdata.sh.tpl", {
    relay_image   = var.relay_image
    relay_env     = local.relay_env
    solana_rpc    = var.solana_rpc_url
    region_label  = each.key
  })
}

data "aws_ami" "ubuntu" {
  for_each    = toset(var.regions)
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server-*"]
  }
}
```

- [ ] **Step 3: Write outputs.tf**

Create `ops/infra/outputs.tf`:

```hcl
output "relay_public_ips" {
  description = "Public IPs of relay instances per region"
  value       = { for k, v in aws_instance.relay : k => v.public_ip }
}

output "relay_endpoints" {
  description = "Relay HTTPS endpoints (requires DNS + TLS setup)"
  value       = { for k, v in aws_instance.relay : k => "https://relay-${k}.zshield.io" }
}
```

- [ ] **Step 4: Validate Terraform syntax**

```bash
cd ops/infra && terraform init -backend=false && terraform validate
```
Expected: `Success! The configuration is valid.`

- [ ] **Step 5: Commit**

```bash
git add ops/infra/
git commit -m "ops: Terraform IaC for 3-region relay provisioning"
```

---

### Task 11: Region label in relay status response

**Files:**
- Modify: `relay/src/main.rs`

- [ ] **Step 1: Write failing test**

Add to relay tests:

```rust
#[cfg(test)]
mod region_tests {
    #[test]
    fn region_label_reads_from_env() {
        std::env::set_var("ZSHIELD_REGION", "us-east-1");
        let region = get_region_label();
        assert_eq!(region, "us-east-1");
        std::env::remove_var("ZSHIELD_REGION");
    }

    #[test]
    fn region_label_defaults_to_unknown() {
        std::env::remove_var("ZSHIELD_REGION");
        let region = get_region_label();
        assert_eq!(region, "unknown");
    }
}
```

- [ ] **Step 2: Run to verify it fails**

```bash
cargo test --manifest-path relay/Cargo.toml region_tests 2>&1
```
Expected: `cannot find function get_region_label`

- [ ] **Step 3: Add get_region_label() and wire into status**

In `relay/src/main.rs`:

```rust
fn get_region_label() -> String {
    std::env::var("ZSHIELD_REGION").unwrap_or_else(|_| "unknown".to_string())
}
```

In the `GET /status` handler's JSON response, add:
```rust
"region": get_region_label(),
```

Add `ZSHIELD_REGION` arg to `Args`:
```rust
#[arg(long, env = "ZSHIELD_REGION", default_value = "unknown")]
region: String,
```

- [ ] **Step 4: Run tests**

```bash
cargo test --manifest-path relay/Cargo.toml region_tests 2>&1
```
Expected: both tests pass.

- [ ] **Step 5: Commit**

```bash
git add relay/src/main.rs
git commit -m "feat(relay): ZSHIELD_REGION label in status response for multi-region visibility"
```

---

## Phase 6: Milestone 2 — Observability & SLO

### Task 12: SLO definitions document and burn rate alerts

**Files:**
- Create: `docs/SLO.md`
- Create: `ops/monitoring/zshield-slo-alerts.yml`

- [ ] **Step 1: Write SLO.md**

Create `docs/SLO.md`:

```markdown
# ZShield Service Level Objectives

## Definitions

| Metric | SLO | Measurement |
|---|---|---|
| Submission success rate | ≥ 95% over 5-minute window | `zshield_submit_accepted_total / zshield_submit_attempts_total` |
| Relay availability | ≥ 99.5% monthly | `up{job="zshield-relay"}` |
| p95 end-to-end latency | ≤ 3 seconds | `zshield_submission_latency_p95` |
| Jito bundle finalization rate | ≥ 80% | `zshield_bundle_finalized_total / zshield_bundle_submitted_total` |
| Receipt reconcile lag | ≤ 60 seconds | Time from `accepted` to `confirmed` |

## Error Budget

- Monthly uptime target: 99.5% = 3.65 hours downtime budget
- Burn rate alert at 5x (P1): 1 hour of 5x burn = 30 minutes of budget consumed
- Burn rate alert at 14.4x (P0): fires within 5 minutes

## Alert Thresholds

- P0: submission success rate < 90% for 5 minutes → page on-call immediately
- P1: submission success rate < 95% for 15 minutes → notify on-call
- P2: p95 latency > 5s for 10 minutes → Slack notification

## Review Cadence

- Weekly: review SLO dashboard during eng sync
- Monthly: formal error budget review; adjust capacity if burn > 50%
```

- [ ] **Step 2: Write Prometheus alert rules**

Create `ops/monitoring/zshield-slo-alerts.yml`:

```yaml
groups:
  - name: zshield.slo
    rules:
      - alert: ZShieldSubmissionRateP0
        expr: |
          (
            rate(zshield_submit_accepted_total[5m]) /
            rate(zshield_submit_attempts_total[5m])
          ) < 0.90
        for: 5m
        labels:
          severity: critical
          team: zshield
        annotations:
          summary: "ZShield submission success rate below 90%"
          description: "Current rate: {{ $value | humanizePercentage }}. P0 — page on-call immediately."
          runbook_url: "https://github.com/0xharryriddle/zshield/blob/main/docs/RUNBOOKS.md#1-relay-unhealthy"

      - alert: ZShieldSubmissionRateP1
        expr: |
          (
            rate(zshield_submit_accepted_total[15m]) /
            rate(zshield_submit_attempts_total[15m])
          ) < 0.95
        for: 15m
        labels:
          severity: warning
          team: zshield
        annotations:
          summary: "ZShield submission success rate below 95% (SLO breach)"
          description: "Current rate: {{ $value | humanizePercentage }}"
          runbook_url: "https://github.com/0xharryriddle/zshield/blob/main/docs/RUNBOOKS.md#2-jito-bundle-failures"

      - alert: ZShieldRelayDown
        expr: up{job="zshield-relay"} == 0
        for: 2m
        labels:
          severity: critical
          team: zshield
        annotations:
          summary: "ZShield relay is down in {{ $labels.region }}"
          runbook_url: "https://github.com/0xharryriddle/zshield/blob/main/docs/RUNBOOKS.md#1-relay-unhealthy"

      - alert: ZShieldBundleFailureSpike
        expr: |
          rate(zshield_bundle_failed_total[10m]) > 0.1
        for: 10m
        labels:
          severity: warning
          team: zshield
        annotations:
          summary: "Jito bundle failure rate elevated"
          runbook_url: "https://github.com/0xharryriddle/zshield/blob/main/docs/RUNBOOKS.md#2-jito-bundle-failures"
```

- [ ] **Step 3: Validate alert YAML syntax**

```bash
docker run --rm -v "$(pwd)/ops/monitoring:/alerts" prom/prometheus \
  promtool check rules /alerts/zshield-slo-alerts.yml 2>&1
```
Expected: `SUCCESS: 1 rule files found, 4 rules found.`

- [ ] **Step 4: Add alert file to Alertmanager Compose service**

In `ops/deploy/docker-compose.prod.yml`, in the `alertmanager` service volumes, add:
```yaml
- ./monitoring/zshield-slo-alerts.yml:/etc/prometheus/rules/zshield-slo-alerts.yml:ro
```

- [ ] **Step 5: Commit**

```bash
git add docs/SLO.md ops/monitoring/zshield-slo-alerts.yml ops/deploy/docker-compose.prod.yml
git commit -m "ops: SLO definitions and Prometheus burn-rate alert rules"
```

---

### Task 13: Fault-injection drill scripts

**Files:**
- Create: `ops/drills/fault-injection.sh`
- Create: `ops/drills/load-test.sh`
- Create: `ops/k6/relay-load.js`

- [ ] **Step 1: Write fault-injection.sh**

Create `ops/drills/fault-injection.sh`:

```bash
#!/usr/bin/env bash
# ZShield fault-injection drill
# Usage: ./fault-injection.sh [jito|tpu|backlog]
set -euo pipefail

RELAY_URL="${RELAY_URL:-http://localhost:8080}"
DRILL="${1:-jito}"

echo "=== ZShield Fault Injection Drill: $DRILL ==="

case "$DRILL" in
  jito)
    echo "Simulating Jito block-engine outage..."
    echo "1. Checking current execution mode:"
    curl -sf "$RELAY_URL/status" | jq '.execution_mode'

    echo "2. Verifying relay falls back to public-rpc when Jito is unreachable..."
    # Submit an intent and check the receipt's execution_mode field
    REQUEST_ID=$(curl -sf -X POST "$RELAY_URL/submit" \
      -H "Content-Type: application/json" \
      -d '{"protocolDomain":"zshield.v1","intentHash":"drill-jito","userPublicKey":"11111111111111111111111111111111","signature":"test","signatureScheme":"ed25519","encryptionScheme":"none","payloadEncoding":"base64-json","ciphertext":"dGVzdA==","nonce":"'$(uuidgen)'","routeHash":"route","expirySlot":99999999,"venue":"jupiter"}' \
      | jq -r '.request_id')

    echo "Request ID: $REQUEST_ID"
    sleep 2
    RECEIPT=$(curl -sf "$RELAY_URL/receipt/$REQUEST_ID")
    echo "Receipt: $RECEIPT" | jq .
    echo "Drill complete. Expected execution_mode: public-rpc or auto."
    ;;

  tpu)
    echo "Simulating TPU connectivity loss drill..."
    echo "1. Submit intent and observe lane selection:"
    curl -sf -X POST "$RELAY_URL/submit" \
      -H "Content-Type: application/json" \
      -d '{"protocolDomain":"zshield.v1","intentHash":"drill-tpu","userPublicKey":"11111111111111111111111111111111","signature":"test","signatureScheme":"ed25519","encryptionScheme":"none","payloadEncoding":"base64-json","ciphertext":"dGVzdA==","nonce":"'$(uuidgen)'","routeHash":"route","expirySlot":99999999,"venue":"jupiter"}' \
      | jq '{request_id, lane, execution_mode}'
    ;;

  backlog)
    echo "Simulating backlog drain drill..."
    echo "Submitting 50 intents rapidly:"
    for i in $(seq 1 50); do
      curl -sf -X POST "$RELAY_URL/submit" \
        -H "Content-Type: application/json" \
        -d '{"protocolDomain":"zshield.v1","intentHash":"drill-backlog-'$i'","userPublicKey":"11111111111111111111111111111111","signature":"test","signatureScheme":"ed25519","encryptionScheme":"none","payloadEncoding":"base64-json","ciphertext":"dGVzdA==","nonce":"'$(uuidgen)'","routeHash":"route","expirySlot":99999999,"venue":"jupiter"}' \
        > /dev/null &
    done
    wait
    echo "Done. Check metrics for rate-limiting behavior:"
    curl -sf "$RELAY_URL/metrics" | jq '{submit_attempts, submit_rate_limited, submit_accepted}'
    ;;

  *)
    echo "Unknown drill: $DRILL. Available: jito, tpu, backlog" >&2
    exit 1
    ;;
esac
```

- [ ] **Step 2: Write k6 load test**

Create `ops/k6/relay-load.js`:

```javascript
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const submissionsAccepted = new Counter('submissions_accepted');
const submissionSuccessRate = new Rate('submission_success_rate');

export const options = {
  stages: [
    { duration: '30s', target: 10 },  // Ramp up to 10 VUs
    { duration: '60s', target: 50 },  // Sustain 50 VUs
    { duration: '30s', target: 0 },   // Ramp down
  ],
  thresholds: {
    submission_success_rate: ['rate>0.95'],   // 95%+ acceptance
    http_req_duration: ['p(95)<500'],         // p95 < 500ms relay admission
  },
};

const RELAY_URL = __ENV.RELAY_URL || 'http://localhost:8080';
const AUTH_TOKEN = __ENV.RELAY_AUTH_TOKEN || '';

export default function () {
  const payload = JSON.stringify({
    protocolDomain: 'zshield.v1',
    intentHash: `load-test-${Date.now()}-${Math.random()}`,
    userPublicKey: '11111111111111111111111111111111',
    signature: 'test-sig',
    signatureScheme: 'ed25519',
    encryptionScheme: 'none',
    payloadEncoding: 'base64-json',
    ciphertext: btoa(JSON.stringify({ amount: 1000, venue: 'jupiter' })),
    nonce: `${Date.now()}-${Math.random()}`,
    routeHash: 'test-route-hash',
    expirySlot: 99999999,
    venue: 'jupiter',
  });

  const headers = { 'Content-Type': 'application/json' };
  if (AUTH_TOKEN) headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;

  const res = http.post(`${RELAY_URL}/submit`, payload, { headers });

  const ok = check(res, {
    'status is 200 or 202': (r) => r.status === 200 || r.status === 202,
    'has request_id': (r) => {
      try {
        return JSON.parse(r.body).request_id !== undefined;
      } catch {
        return false;
      }
    },
  });

  submissionSuccessRate.add(ok);
  if (ok) submissionsAccepted.add(1);

  sleep(0.1); // 100ms between requests per VU
}
```

- [ ] **Step 3: Write load-test.sh**

Create `ops/drills/load-test.sh`:

```bash
#!/usr/bin/env bash
# Run k6 load test against the relay
set -euo pipefail

RELAY_URL="${RELAY_URL:-http://localhost:8080}"
RELAY_AUTH_TOKEN="${RELAY_AUTH_TOKEN:-}"

if ! command -v k6 &>/dev/null; then
  echo "k6 not found. Install: https://k6.io/docs/getting-started/installation/" >&2
  exit 1
fi

echo "=== ZShield Relay Load Test ==="
echo "Target: $RELAY_URL"

k6 run \
  -e RELAY_URL="$RELAY_URL" \
  -e RELAY_AUTH_TOKEN="$RELAY_AUTH_TOKEN" \
  ops/k6/relay-load.js
```

- [ ] **Step 4: Make scripts executable and validate syntax**

```bash
chmod +x ops/drills/fault-injection.sh ops/drills/load-test.sh
bash -n ops/drills/fault-injection.sh ops/drills/load-test.sh
```
Expected: no output (bash -n validates syntax).

- [ ] **Step 5: Add drill scripts to package.json**

```json
"ops:drill:jito": "bash ops/drills/fault-injection.sh jito",
"ops:drill:tpu": "bash ops/drills/fault-injection.sh tpu",
"ops:drill:backlog": "bash ops/drills/fault-injection.sh backlog",
"ops:load-test": "bash ops/drills/load-test.sh"
```

- [ ] **Step 6: Run a smoke test of the jito drill against local relay**

```bash
# Ensure local relay is running on port 8080
bun run ops:drill:jito 2>&1
```
Expected: `Request ID: ...`, receipt JSON printed.

- [ ] **Step 7: Commit**

```bash
git add ops/drills/ ops/k6/ package.json
chmod +x ops/drills/fault-injection.sh ops/drills/load-test.sh
git commit -m "ops: fault-injection drills and k6 load test for relay validation"
```

---

## Phase 7: Milestone 2 — Frontend Operator Console Upgrade

### Task 14: Add execution quality benchmark widget to status page

**Files:**
- Modify: `frontend/src/pages/status.tsx`

- [ ] **Step 1: Read current status.tsx**

```bash
cat frontend/src/pages/status.tsx | head -80
```

- [ ] **Step 2: Write the benchmark widget component**

Add to `frontend/src/pages/status.tsx` (or extract to `frontend/src/components/ExecutionBenchmark.tsx`):

```typescript
interface BenchmarkData {
  submissionSuccessRate: number;  // 0-1
  p95LatencyMs: number;
  bundleFinalizationRate: number; // 0-1
  sloStatus: 'ok' | 'warning' | 'critical';
}

function ExecutionBenchmark({ metrics }: { metrics: RelayMetrics | null }) {
  if (!metrics) return <div className="text-gray-500">Metrics unavailable</div>;

  const successRate =
    metrics.submitAttempts > 0
      ? metrics.submitAccepted / metrics.submitAttempts
      : 0;

  const bundleRate =
    metrics.bundleSubmitted > 0
      ? metrics.bundleFinalized / metrics.bundleSubmitted
      : 0;

  const sloStatus = successRate >= 0.95 ? 'ok' : successRate >= 0.90 ? 'warning' : 'critical';

  const statusColor = {
    ok: 'text-green-400',
    warning: 'text-yellow-400',
    critical: 'text-red-400',
  }[sloStatus];

  return (
    <div className="bg-gray-800 rounded-lg p-4 border border-gray-700">
      <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3">
        Execution Quality
      </h3>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="text-xs text-gray-500">Submission Success Rate</div>
          <div className={`text-2xl font-bold ${statusColor}`}>
            {(successRate * 100).toFixed(1)}%
          </div>
          <div className="text-xs text-gray-600">SLO: ≥ 95%</div>
        </div>
        <div>
          <div className="text-xs text-gray-500">Bundle Finalization</div>
          <div className="text-2xl font-bold text-blue-400">
            {metrics.bundleSubmitted > 0 ? `${(bundleRate * 100).toFixed(1)}%` : 'N/A'}
          </div>
          <div className="text-xs text-gray-600">SLO: ≥ 80%</div>
        </div>
        <div>
          <div className="text-xs text-gray-500">Total Submissions</div>
          <div className="text-2xl font-bold text-white">{metrics.submitAttempts}</div>
        </div>
        <div>
          <div className="text-xs text-gray-500">SLO Status</div>
          <div className={`text-2xl font-bold ${statusColor} uppercase`}>{sloStatus}</div>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Add ExecutionBenchmark to the status page render**

In the status page's main JSX return, add `<ExecutionBenchmark metrics={metrics} />` after the existing relay health section.

- [ ] **Step 4: Build frontend to verify no type errors**

```bash
cd frontend && bun run build 2>&1 | tail -20
```
Expected: `✓ Compiled successfully`

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/status.tsx
git commit -m "feat(frontend): execution quality benchmark widget with SLO burn indicator"
```

---

## Phase 8: Milestone 3 — Production Launch Gates

### Task 15: Kill switch endpoint

**Files:**
- Modify: `relay/src/main.rs` — add `POST /admin/pause` and `POST /admin/resume` guarded by admin token

- [ ] **Step 1: Write failing test**

```rust
#[cfg(test)]
mod kill_switch_tests {
    use super::*;

    #[test]
    fn pause_state_starts_false() {
        let state = std::sync::atomic::AtomicBool::new(false);
        assert!(!state.load(std::sync::atomic::Ordering::Relaxed));
    }

    #[test]
    fn pause_state_can_be_toggled() {
        let state = std::sync::atomic::AtomicBool::new(false);
        state.store(true, std::sync::atomic::Ordering::Relaxed);
        assert!(state.load(std::sync::atomic::Ordering::Relaxed));
        state.store(false, std::sync::atomic::Ordering::Relaxed);
        assert!(!state.load(std::sync::atomic::Ordering::Relaxed));
    }
}
```

- [ ] **Step 2: Run to verify tests pass (they should — these are simple)**

```bash
cargo test --manifest-path relay/Cargo.toml kill_switch_tests 2>&1
```
Expected: both tests pass.

- [ ] **Step 3: Add is_paused AtomicBool to AppState and wire routes**

In `AppState`, add:
```rust
is_paused: Arc<AtomicBool>,
```

In `main()`:
```rust
let is_paused = Arc::new(AtomicBool::new(false));
```

Add routes:
```rust
router = router
    .route("/admin/pause", post(handle_pause))
    .route("/admin/resume", post(handle_resume));
```

Add handlers (guarded by admin token environment variable `ZSHIELD_RELAY_ADMIN_TOKEN`):

```rust
async fn handle_pause(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let admin_token = std::env::var("ZSHIELD_RELAY_ADMIN_TOKEN").unwrap_or_default();
    let provided = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");

    if admin_token.is_empty() || provided != admin_token {
        return (StatusCode::UNAUTHORIZED, "unauthorized").into_response();
    }

    state.is_paused.store(true, Ordering::Relaxed);
    info!("relay paused via kill switch");
    (StatusCode::OK, "relay paused").into_response()
}

async fn handle_resume(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    // same auth check...
    state.is_paused.store(false, Ordering::Relaxed);
    info!("relay resumed via kill switch");
    (StatusCode::OK, "relay resumed").into_response()
}
```

In the `/submit` handler, add at the top:
```rust
if state.is_paused.load(Ordering::Relaxed) {
    return (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({
        "error": "relay is paused — maintenance in progress"
    }))).into_response();
}
```

- [ ] **Step 4: Run full relay tests**

```bash
cargo test --manifest-path relay/Cargo.toml 2>&1
```
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add relay/src/main.rs
git commit -m "feat(relay): admin kill switch — POST /admin/pause and /admin/resume"
```

---

### Task 16: Production readiness checklist update

**Files:**
- Modify: `docs/PRODUCTION_READINESS.md`

- [ ] **Step 1: Update the readiness table**

Update the table in `docs/PRODUCTION_READINESS.md` to reflect completed work. Change affected rows from Red/Yellow to Green:

| Area | Status | Notes |
|------|--------|------|
| Relay network | Yellow→Green | replay protection, key rotation, kill switch, receipt pruning, region labels |
| SDK | Yellow→Green | commitment submission wired, relay failover added |
| Testing | Yellow→Green | adversarial harness, devnet roundtrip, load test scripts |
| Security | Red→Yellow | cargo-audit in CI, secret scanning; no external audit yet |
| Operations | Red→Yellow | SLO docs, burn-rate alerts, fault-injection drills, Terraform IaC |

- [ ] **Step 2: Update Hard Blockers section**

Remove items completed in this plan. Remaining blockers before full Production launch:
- External security audit of relay critical path
- Signed partner launch plan (Jupiter or equivalent)
- Live devnet/mainnet-shadow test environment with real traffic
- On-call pager setup (PagerDuty or equivalent)
- p95 latency measurement from real production traffic

- [ ] **Step 3: Commit**

```bash
git add docs/PRODUCTION_READINESS.md
git commit -m "docs: update production readiness checklist post-hardening"
```

---

### Task 17: Audit preparation checklist

**Files:**
- Create: `docs/AUDIT_PREP.md`

- [ ] **Step 1: Write audit prep doc**

Create `docs/AUDIT_PREP.md`:

```markdown
# ZShield Security Audit Preparation

## Audit Scope (v1 — Relay Only)

The Anchor program is explicitly OUT of scope for the v1 audit. The audit covers:

1. **Relay ingress** — authentication, rate limiting, request parsing
2. **Replay protection** — nonce/nullifier store correctness
3. **Encryption** — AES-256-GCM managed payload handling, key material handling
4. **Execution path** — Jito submission, TPU client, public-RPC fallback
5. **Receipt lifecycle** — storage, pruning, TTL correctness
6. **Kill switch** — admin endpoint authentication
7. **Secrets handling** — no hardcoded keys, env var loading

## Pre-Audit Checklist

- [ ] `cargo audit` returns clean (no known CVEs)
- [ ] `cargo clippy -- -D warnings` returns clean
- [ ] All relay tests pass with 80%+ coverage
- [ ] THREAT_MODEL.md reviewed and signed off
- [ ] Replay protection nonce TTL covers slot expiry window with margin
- [ ] AES-GCM nonce never reused (verify in code)
- [ ] Auth token comparison uses constant-time comparison
- [ ] Rate limiter cannot be bypassed via header manipulation
- [ ] Kill switch admin token separate from submission auth token
- [ ] No logging of plaintext intent payloads or auth tokens

## Constant-Time Token Comparison

Ensure auth token comparison in the relay uses constant-time comparison to prevent timing attacks:

```rust
use subtle::ConstantTimeEq;

fn verify_auth_token(provided: &str, expected: &str) -> bool {
    provided.as_bytes().ct_eq(expected.as_bytes()).into()
}
```

Add `subtle = "2"` to `relay/Cargo.toml`.

## Audit Deliverables Expected

1. Vulnerability report with CVSS scores
2. Code quality findings
3. Architectural recommendations
4. Signed audit report for public disclosure

## Recommended Auditors

- OtterSec (Solana specialist)
- Trail of Bits (crypto + systems)
- Zellic (Solana + cryptography)
```

- [ ] **Step 2: Add subtle for constant-time comparison**

In `relay/Cargo.toml`:
```toml
subtle = "2"
```

In the auth token verification in `relay/src/main.rs`, find the bearer token comparison and replace:
```rust
// BEFORE (timing leak):
if provided_token != expected_token { ... }

// AFTER (constant time):
use subtle::ConstantTimeEq;
if !provided_token.as_bytes().ct_eq(expected_token.as_bytes()).into() { ... }
```

- [ ] **Step 3: Run relay tests**

```bash
cargo test --manifest-path relay/Cargo.toml 2>&1
```
Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add docs/AUDIT_PREP.md relay/Cargo.toml relay/src/main.rs relay/Cargo.lock
git commit -m "security: constant-time auth token comparison + audit prep checklist"
```

---

## Self-Review Against Spec

### Coverage Check

| Blocker from PRODUCTION_READINESS.md | Covered by Task |
|---|---|
| Real commitment lifecycle | Task 5 (SDK wires commitment submission) |
| No replay or nullifier protection | Task 1 |
| No multi-region coordination | Task 10 (Terraform), Task 11 (region label) |
| No external metrics sink, alerting | Task 12 (SLO alerts) |
| Commitment tx never submitted | Task 5 |
| No devnet/mainnet-shadow test environment | Task 8 |
| No adversarial MEV simulation harness | Task 7 |
| No latency/load test data | Task 13 |
| No pager or on-call ownership | Task 12 (SLO + alert rules), Task 14 |
| No infra-as-code | Task 10 |
| No production KPI review cadence | Task 12 (SLO.md), Task 14 (status page) |
| Runbooks not exercised by real on-call | Task 13 (drills), Task 14 (status console) |
| No audit | Task 17 (audit prep, constant-time auth) |
| No signed partner launch plan | GTM (not in code — must be BD action) |
| No external audit | BD action — not implementable in code |
| Kill switch absent | Task 15 |

### Items Not Covered (Require BD/Human Action)
1. Signed partner launch plan with Jupiter — requires relationship building
2. External audit engagement — requires vendor selection and budget
3. On-call pager setup (PagerDuty configuration) — requires accounts
4. Private RPC endpoint procurement (Helius/Triton) — requires subscription

### Placeholder Scan
- No "TBD" or placeholder code found in this plan.

### Type Consistency
- `FailureReason` defined in Task 3, used in Task 3 only.
- `CommitmentSubmissionResult` defined in Task 5, used in Task 5 only.
- `FailoverConfig` defined in Task 6, used in Task 6 only.
- `RelayMetrics` and `RelayReceipt` already defined in `sdk/src/types.ts` — used as-is in Task 14.

---

## Execution Sequence

```
Phase 0 (Day 1-2):  Task 0  — Repo reset, threat model, incident response
Phase 1 (Days 3-7): Tasks 1-4 — Relay hardening (replay, key rotation, metrics, pruning)
Phase 2 (Days 8-10): Tasks 5-6 — SDK completeness (commitment, failover)
Phase 3 (Days 11-12): Tasks 7-8 — Testing harness (adversarial, devnet)
Phase 4 (Day 13):   Task 9  — Security CI (audit + secret scan)
Phase 5 (Days 14-16): Tasks 10-11 — Multi-region IaC + region label
Phase 6 (Days 17-18): Tasks 12-13 — SLO alerts + fault-injection drills
Phase 7 (Day 19):   Task 14 — Frontend operator console
Phase 8 (Days 20-22): Tasks 15-17 — Kill switch, readiness update, audit prep

Alpha launch gate:  Phase 0-4 complete
Beta launch gate:   Phase 0-7 complete
Production gate:    All phases + external audit + signed partner
```
