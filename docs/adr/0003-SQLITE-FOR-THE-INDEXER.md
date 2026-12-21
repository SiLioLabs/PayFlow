# 0003. Use embedded SQLite as the indexer's default store

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Soroban RPC only keeps recent ledgers, so merchant analytics, reports and dashboards need events persisted off-chain. Most deployments are a single operator running a few scripts on one machine. A database server would add setup, credentials and operations work before anyone sees a number.

## Decision

`scripts/indexer.ts` writes events to an embedded SQLite file (`data/events.db` by default) through Node's built-in `node:sqlite`, so no native module or server is needed.

- The schema is defined only by numbered migrations in `scripts/db/migrations/`.
- Writes are idempotent upserts (`ON CONFLICT(id)`) keyed on the event's position (tx hash + operation and event index). Combined with the `last_ledger` cursor in `meta`, a restart never duplicates events.
- Readers (`indexer-api.ts`, `merchant-queries.ts`, reports) use the same file, read-only.

PostgreSQL remains available behind the same `IndexerStore` interface (`scripts/db/store.ts`) when `DATABASE_URL` is a `postgres://` URL, for deployments that outgrow one file.

## Consequences

- One command starts indexing; backups are a hot `VACUUM INTO` snapshot taken while the indexer keeps running (`backup-indexer-db.ts`).
- A single writer process per database file. Running several indexers, or readers on other hosts, needs the PostgreSQL backend.
- Requires Node.js 22.13.0 or newer, where `node:sqlite` no longer needs an experimental flag (the root `package.json` enforces this minimum).
- Both backends must keep the same schema and upsert semantics; the migration and round-trip tests in `scripts/db/` guard that.

Related: [Indexer HTTP API](../INDEXER-API.md).
