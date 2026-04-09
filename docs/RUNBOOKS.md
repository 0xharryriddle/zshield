# ZShield Runbooks

## Scope

These runbooks cover the current relay hot path:

- signed-intent admission
- Jito execution
- direct validator-RPC execution
- private-lane execution
- public-RPC fallback
- receipt persistence
- edge metrics

They do not cover the Anchor prototype because it is not in the production trust path.

Executable operator drills live under `ops/drills/`:

- `bun run ops:drill:jito`
- `bun run ops:drill:tpu`
- `bun run ops:drill:backlog`

## 1. Relay Unhealthy

Symptoms:

- `GET /health` fails
- frontend operator panel shows relay unreachable
- Prometheus scrape fails

Checks:

1. Confirm the process is running and bound to the expected port.
2. Check relay logs for startup errors, keypair read failure, or receipt-store path errors.
3. Verify the Solana RPC URL is reachable from the relay host.
4. Check disk permissions for the receipt snapshot directory.

Immediate action:

1. Restart the relay.
2. If restart fails, switch traffic to another region or disable the public demo endpoint.

## 2. Jito Bundle Failures

Symptoms:

- `zshield_bundle_failed_total` rises
- receipts remain `failed` or `submitted`
- UI shows bundle ids but no finalization

Checks:

1. Confirm `ZSHIELD_RELAY_JITO_URL` is correct.
2. Test the block-engine endpoint manually.
3. Check whether signed transactions have expired blockhashes.
4. Compare bundle failures against public-RPC success.

Immediate action:

1. Set execution mode to `public-rpc` or `auto` without Jito if the block engine is degraded.
2. Notify alpha users that protected execution is temporarily on fallback lanes.

## 3. Validator RPC Failures

Symptoms:

- `tpu` mode returns `failed`
- `auto` mode skips validator RPC and falls through to the private lane or public RPC after native TPU and validator-RPC attempts
- no signatures returned from the configured validator RPC endpoints

Checks:

1. Confirm `ZSHIELD_RELAY_VALIDATOR_RPC_URLS` points at reachable validator RPC endpoints.
2. Confirm `ZSHIELD_RELAY_VALIDATOR_RPC_AUTH_TOKEN` matches the downstream service if auth is enabled.
3. Check downstream validator RPC logs for request rejection or authentication failures.

Immediate action:

1. Switch execution mode to `jito` or `public-rpc` if the validator partner is degraded.
2. Remove bad validator RPC URLs from the active environment until the partner endpoint is stable.

## 4. Native TPU Failures

Symptoms:

- `tpu` mode returns `failed` before falling back to validator RPC or public RPC
- relay detail mentions `native TPU client initialization failed` or `native TPU submission failed`
- the same signed transaction succeeds on validator RPC but not on native TPU

Checks:

1. Confirm `ZSHIELD_RELAY_TPU_WEBSOCKET_URL` points at the correct Solana websocket endpoint, or confirm the relay RPC URL can derive it correctly.
2. Check that the websocket endpoint is reachable from the relay host and not blocked by egress rules.
3. Verify the signed transaction payload is valid and not already expired or rejected upstream.

Immediate action:

1. Leave execution mode on `auto` so the relay can fall through to validator RPC, the private lane, or public RPC.
2. If native TPU is consistently degraded, set execution mode to `jito`, `public-rpc`, or remove the TPU websocket override until the websocket path is stable.

## 5. Private Lane Bridge Failures

Symptoms:

- validator RPC is unavailable and the relay falls through to the custom private-lane bridge
- no signatures returned from the configured private lane endpoint
- the bridge returns structured errors while validator RPC endpoints are healthy or absent

Checks:

1. Confirm `ZSHIELD_RELAY_PRIVATE_LANE_URL` is reachable.
2. Confirm `ZSHIELD_RELAY_PRIVATE_LANE_AUTH_TOKEN` matches the downstream bridge.
3. Check downstream validator/private-lane bridge logs for request rejection.

Immediate action:

1. Prefer direct validator RPC URLs over the bridge when a partner supports them.
2. Remove the private lane URL from the active environment until the bridge is stable.

## 6. Receipt Backlog Growing

Symptoms:

- `zshield_pending_receipt_count` climbs
- receipts remain `submitted`
- `zshield_last_reconcile_at_ms` becomes stale

Checks:

1. Verify the reconciliation loop is still running.
2. Check Solana RPC status responsiveness.
3. Confirm the relay is not CPU or I/O starved.
4. Verify `ZSHIELD_RELAY_SUBMISSION_RETRY_AFTER_MS` and `ZSHIELD_RELAY_SUBMISSION_MAX_ATTEMPTS` are appropriate for current venue latency.

Immediate action:

1. Restart the relay if reconcile freshness is stale.
2. If retries are firing too slowly or too aggressively, tune the submission retry envs and redeploy.
3. Reduce traffic or shift traffic to another region if backlog keeps growing.

## 7. Receipt Store Dirty Or Flush Lag

Symptoms:

- UI shows snapshot state as `dirty`
- `lastFlushMs` stops moving
- receipts disappear after restart

Checks:

1. Verify receipt-store path is writable.
2. Check free disk space.
3. Check for repeated flush errors in logs.

Immediate action:

1. Fix filesystem permissions or move the snapshot path to healthy storage.
2. Restart only after the snapshot path is healthy.

## 8. Rate Limit Spikes

Symptoms:

- `zshield_submit_rate_limited_total` spikes
- alpha users report `429` responses

Checks:

1. Identify whether traffic is concentrated on one wallet or token.
2. Determine whether the source is legitimate burst traffic or abuse.
3. Review the current rate-limit window and max-request settings.

Immediate action:

1. Raise thresholds temporarily for known design partners if needed.
2. Block or isolate abusive clients.
3. If the spike is expected launch traffic, tune thresholds and redeploy.

## 9. Deployment Checklist

Before any relay deployment:

1. `cargo test --manifest-path relay/Cargo.toml`
2. `bun run test`
3. `bun run test:integration`
4. `bun run build`
5. verify `/health`
6. verify `/metrics/prometheus`
7. verify one protected swap on the target environment
