# ZShield Incident Response

## Severity Levels

| Level | Description | Response Time |
|---|---|---|
| P0 | Relay down, all submissions failing | 15 minutes |
| P1 | Execution lane degraded, fallback active | 1 hour |
| P2 | Elevated failure rate or metrics lag | 4 hours |
| P3 | Non-critical dashboard or latency issue | Next business day |

## P0: Relay Down

1. Check `GET /health` from an external probe.
2. Check relay logs and receipt-store path health.
3. Check container status or process supervisor state.
4. Verify the Solana RPC URL is reachable from the relay host.
5. Restart the relay service.
6. If restart fails, switch traffic to another region or disable the public demo endpoint.
7. Notify the internal incident channel within 5 minutes.

## P1: Jito Lane Degraded

1. Check `zshield_bundle_failed_total` and recent bundle receipts.
2. Switch to `auto` or `public-rpc` if Jito is the failing lane.
3. Confirm fallback lanes are visible through `/status` and recent receipts.
4. Notify users that protected execution is running on fallback lanes.

## P1: TPU Lane Degraded

1. Check relay detail strings for native TPU initialization or submission failures.
2. Confirm `ZSHIELD_RELAY_TPU_WEBSOCKET_URL` is reachable.
3. Verify validator-RPC or private-lane fallback is still healthy.
4. Remove the TPU websocket override or switch execution mode if TPU is persistently degraded.

## Rollback

1. Re-render deploy config from the last known-good env.
2. Re-run deploy validation.
3. Roll the previous image or restart the previous deployment manifest.
4. Verify `/health`, `/status`, `/metrics/prometheus`, and one protected swap before reopening traffic.

## Communication

- Internal: incident channel / on-call handoff
- External: public status page or banner within 10 minutes for P0/P1
- Users: frontend incident banner or partner message with fallback status
