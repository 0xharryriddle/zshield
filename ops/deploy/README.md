# ZShield Deploy Stack

This directory contains a self-hostable Docker Compose stack for the relay, frontend, Prometheus, Alertmanager, and Grafana.

## Files

- `docker-compose.prod.yml`: production-oriented stack definition
- `docker-compose.staging.yml`: staging-oriented overlay
- `docker-compose.production.yml`: production-oriented overlay with stricter required envs
- `.env.example`: generic environment variables
- `.env.staging.example`: staging example env
- `.env.production.example`: production example env
- `bootstrap-env.sh`: creates a starter `.env` for staging or production
- `validate-env.sh`: checks required envs, rendered config, and keypair presence
- `render-alertmanager-config.sh`: renders secret-driven Alertmanager config for deploys
- `secrets/relay-keypair.json`: relay signer keypair mount path

## Bring-Up

1. Bootstrap an env file:

```bash
bash ops/deploy/bootstrap-env.sh staging ops/deploy/.env
```

2. Put the relay keypair JSON at `ops/deploy/secrets/relay-keypair.json`.
3. Edit `ops/deploy/.env` and fill in real values.
4. Render the Alertmanager config:

```bash
bash ops/deploy/render-alertmanager-config.sh ops/deploy/.env ops/deploy/generated/alertmanager.yml
```

5. Validate the environment:

```bash
bash ops/deploy/validate-env.sh staging ops/deploy/.env
```

6. Run:

```bash
docker compose --env-file ops/deploy/.env \
  -f ops/deploy/docker-compose.prod.yml \
  -f ops/deploy/docker-compose.staging.yml \
  up -d --build
```

7. Check:

- frontend: `http://127.0.0.1:${ZSHIELD_FRONTEND_PORT:-3000}`
- relay: `http://127.0.0.1:${ZSHIELD_RELAY_PORT:-8080}/status`
- Prometheus: `http://127.0.0.1:${ZSHIELD_PROMETHEUS_PORT:-9090}`
- Alertmanager: `http://127.0.0.1:${ZSHIELD_ALERTMANAGER_PORT:-9093}`
- Grafana: `http://127.0.0.1:${ZSHIELD_GRAFANA_PORT:-3001}`

## Notes

- This is a self-hostable deployment path, not a multi-region production control plane.
- Replace the example Alertmanager receiver destinations before exposing the stack publicly.
- Slack and PagerDuty receivers are optional and render only when their env vars are set.
- The frontend points at the internal relay service name by default inside the Compose network.
- Harden admin credentials, secrets handling, and persistent storage before treating this as production.

## Production Overlay

For a production-shaped deploy:

```bash
bash ops/deploy/bootstrap-env.sh production ops/deploy/.env
bash ops/deploy/render-alertmanager-config.sh ops/deploy/.env ops/deploy/generated/alertmanager.yml
bash ops/deploy/validate-env.sh production ops/deploy/.env
docker compose --env-file ops/deploy/.env \
  -f ops/deploy/docker-compose.prod.yml \
  -f ops/deploy/docker-compose.production.yml \
  up -d --build
```
