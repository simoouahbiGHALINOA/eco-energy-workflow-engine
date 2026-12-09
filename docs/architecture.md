# Energy operations workflow architecture

## Purpose

This service tracks operational work associated with an energy asset. Workflow kinds are limited to maintenance, meter review, demand response, and grid dispatch. It is intentionally separate from an energy simulator: workflows describe review and execution status, not modeled generation, battery behavior, or grid balance.

## State machine

```text
queued -> validated -> scheduled -> executing -> completed
   |          |            |
   +----------+------------+----> cancelled
```

Cancellation is allowed only before execution. `completed` and `cancelled` are terminal. Each legal transition creates a new record value, increments a monotonic revision, and appends one event containing its sequence, previous/next state, actor, and optional note. The domain logic is pure and makes no clock or random calls, so the same workflow and transition input yield the same event data.

## API and storage

`src/workflow-engine.mjs` validates exact field sets, safe identifiers, supported work kinds, valid state changes, and bounded plain-text notes. `src/server.mjs` limits JSON requests to 16 KiB, serializes writes within one process, rejects duplicate IDs, and stores records under `ECO_DATA_DIR` (default `.data`). State is persisted by writing a temporary sibling file and renaming it atomically.

The HTTP API has no authentication and does not coordinate multiple server processes. It should remain on loopback for local development; production integration requires identity, authorization, concurrency control, and operational review.

## Non-goals

The workflow engine does not model energy or perform dispatch. It has no grid/system connection, device control, scheduling optimizer, meter ingestion, safety interlocks, or external identity provider. `executing` and `completed` are record states, not confirmation that a real-world operation occurred.
