# ZShield Operator Drills

These scripts turn the incident runbooks into executable checks against a running relay.

By default they target `http://127.0.0.1:8080`. Override with:

```bash
export ZSHIELD_RELAY_URL=http://relay.example.com:8080
```

## Drills

- `check-jito-fallback.sh`
  - checks bundle failure counters and whether fallback lanes show up in recent receipts
- `check-tpu-fallback.sh`
  - checks TPU lane configuration and whether downstream fallback lanes appear after TPU failures
- `check-receipt-backlog.sh`
  - checks pending receipt backlog and reconcile freshness against the current alpha thresholds

## Usage

```bash
ops/drills/check-jito-fallback.sh
ops/drills/check-tpu-fallback.sh
ops/drills/check-receipt-backlog.sh
```

These are operator checks, not active fault injectors. Use them during drills, after config changes, and during incident response to verify that the relay surfaces show the expected fallback behavior.

