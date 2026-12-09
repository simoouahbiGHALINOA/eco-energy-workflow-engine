# eco-energy-workflow-engine

A small, deterministic operations engine for tracking energy-asset work: maintenance, meter review, demand response, and grid dispatch. Each workflow follows an explicit state machine and appends an immutable, ordered transition event.

## What it does

- Creates operations work items tied to an energy asset.
- Enforces the lifecycle `queued → validated → scheduled → executing → completed`.
- Allows cancellation from `queued`, `validated`, or `scheduled`; completed and cancelled jobs are terminal.
- Records revision numbers, transition actors, and optional bounded notes.
- Persists workflow state locally as JSON and serves a small HTTP API.

This is operational recordkeeping only: it does not calculate an energy forecast, dispatch equipment, or communicate with a grid.

## Run locally

Requires Node.js 22 or newer; there are no runtime dependencies.

```powershell
npm ci
npm run lint
npm test
npm run build
npm start
```

The service binds to `127.0.0.1:4174` by default. Set `PORT` to change the port and `ECO_DATA_DIR` to choose the local data directory.

## API

- `GET /health` — service status.
- `GET /workflows` — list saved operations workflows.
- `POST /workflows` — create a workflow with `{ "id": "job-01", "assetId": "turbine-4", "kind": "maintenance" }`.
- `POST /workflows/{id}/transitions` — advance a workflow with `{ "to": "validated", "actor": "operator-1", "note": "optional" }`.

Allowed kinds are `maintenance`, `meter-review`, `demand-response`, and `grid-dispatch`. Identifiers are limited to 80 safe characters and notes to 280 characters. Request bodies are limited to 16 KiB. Duplicate IDs return `409`; unknown workflows return `404`; invalid transitions return `400`.

## Architecture

- `src/workflow-engine.mjs` contains pure creation, validation, and transition logic.
- `src/server.mjs` provides bounded JSON input, serialized writes, an HTTP API, and local persistence.
- `test/server.test.mjs` covers lifecycle invariants, validation, event ordering, persistence, duplicate submissions, and malformed/oversized requests.
- `docs/architecture.md` describes the transition rules and persistence model; `docs/index.html` is the project-specific Pages landing page.

See [docs/architecture.md](docs/architecture.md) for the full lifecycle.

## Safety and scope

This starter has no authentication and is intended for local development. It records work states only; it does not issue control commands, change setpoints, make safety decisions, or validate real operating procedures. Integrate with real operator systems only behind appropriate identity, authorization, review, and audit controls.
