# Frontend Workspace

## Scope
- Browser wallet integration
- Operator visibility for relay health and receipts
- Protocol showcase UX for live demo flows

## Current State
- Uses the real `@zshield/sdk` flow, not a mock swap path.
- Targets Phantom-style injected wallets in the browser.
- Polls relay status, relay metrics, recent receipts, and per-request receipt timeline.
- Surfaces Jito bundle id/status when the relay provides them.
- Exposes a separate `/status` page for public operator and launch-status visibility, including region, admin state, and execution-quality SLO indicators.
- Acts as a product showcase and light operator demo, not a full operations console.

## Rules
- Do not fake the swap path when the real SDK path can be used.
- Keep browser-only secrets out of the frontend.
- Favor operator clarity over decorative UI complexity.
- Do not put relay shared secrets in public env vars.
- Keep env usage aligned with `frontend/.env.example`.

## Commands
- `bun run dev`
- `bun run build`

## Required Env
- `NEXT_PUBLIC_ZSHIELD_RELAY_URL`
- `NEXT_PUBLIC_ZSHIELD_RPC_URL`
- `NEXT_PUBLIC_ZSHIELD_PROGRAM_ID`
- Optional Jupiter overrides may be supplied for demos and tests.
