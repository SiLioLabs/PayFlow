---
verified_against: 0.1.0
---

# PayFlow Documentation

This is the documentation index for PayFlow (FlowPay) — decentralized subscriptions and recurring payments on Stellar (Soroban).

Use this page to navigate the guides under `docs/`. Every link below resolves to a file in this repository; if you find a link that does not resolve, run [`check-doc-links.mjs`](../check-doc-links.mjs) from the repository root to surface it.

## Project overview

| Document | Purpose |
|----------|---------|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | System design, storage tiers, module map, TTL strategy |
| [`API.md`](API.md) | Full contract function reference (auth, errors, events) |
| [`security/SECURITY-MODEL.md`](security/SECURITY-MODEL.md) | Security model, threat model, auth matrix, audit preparation |
| [`DAILY-LIMITS.md`](DAILY-LIMITS.md) | Per-user daily spending caps for `pay_per_use` / `pay_per_use_to` |
| [`LIMITS.md`](LIMITS.md) | Batch and pagination caps enforced by the contract |
| [`TESTING.md`](TESTING.md) | Running contract, frontend, and scripts tests |
| [`DEPLOYMENT.md`](DEPLOYMENT.md) | Deploy pipeline and health gates |
| [`MAINNET-DEPLOYMENT.md`](MAINNET-DEPLOYMENT.md) | Mainnet go-live checklist |
| [`REFERRALS.md`](REFERRALS.md) | Referral system — data model, subscribe auth, self-referral, events, frontend |
| [`FRONTEND.md`](FRONTEND.md) | Frontend architecture guide |
| [`FRONTEND-COMPONENTS.md`](FRONTEND-COMPONENTS.md) | Frontend component reference (props, hooks, services) |
| [`KEEPER.md`](KEEPER.md) | Keeper runtime, flags, and configuration |
| [`RUNBOOK.md`](RUNBOOK.md) | Keeper alert response procedures |
| [`../scripts/lib/README-COORDINATION.md`](../scripts/lib/README-COORDINATION.md) | Multi-keeper coordination (sharding and locks) |
| [`ONBOARDING.md`](ONBOARDING.md) | Contributor onboarding walkthrough |

## Integrations

| Document | Purpose |
|----------|---------|
| [`FRONTEND.md`](FRONTEND.md) | Frontend integration guide — read-only vs authenticated invocations, subscription status enums, paginated index processing, client-side rendering patterns, error handling, best practices |

This guide is aligned with [`FRONTEND.md`](FRONTEND.md) and the codebase under `frontend/src/` (notably `stellar.ts` and `frontend/src/components`).

## Development

| Document | Purpose |
|----------|---------|
| [`development/LOCAL-CHECKS.md`](development/LOCAL-CHECKS.md) | Local checks to run before a PR  |
| [`ACCESSIBILITY-MANUAL-CHECKLIST.md`](ACCESSIBILITY-MANUAL-CHECKLIST.md) | Manual accessibility test checklist |
| [`development/NETWORK-MATRIX.md`](development/NETWORK-MATRIX.md) | Aligning frontend, scripts, and contract tests on the same network |
| [`development/PERFORMANCE-BENCHMARKING.md`](development/PERFORMANCE-BENCHMARKING.md) | Contract benchmark interpretation and regression detection |
| [`development/TESTING-RUNBOOK.md`](development/TESTING-RUNBOOK.md) | Contract test patterns: ledger time, mocking, panic testing |
| [`development/SECURITY-AUDITS.md`](development/SECURITY-AUDITS.md) | cargo-audit and npm-audit setup, audit.toml allowlist format, adding exceptions |

## Operations

| Document | Purpose |
|----------|---------|
| [`operations/INDEX.md`](operations/INDEX.md) | Operations index — situation-to-runbook map |
| [`operations/KEEPER-RUNBOOK.md`](operations/KEEPER-RUNBOOK.md) | Keeper runbook |
| [`operations/TROUBLESHOOTING.md`](operations/TROUBLESHOOTING.md) | Troubleshooting runbook |
| [`operations/TWO-STEP-ADMIN-PLAYBOOKS.md`](operations/TWO-STEP-ADMIN-PLAYBOOKS.md) | Two-step admin playbooks |
| [`operations/INDEXER-BACKUP-RESTORE.md`](operations/INDEXER-BACKUP-RESTORE.md) | SQLite indexer backup and restore procedure |

## Security

| Document | Purpose |
|----------|---------|
| [`security/SECURITY-MODEL.md`](security/SECURITY-MODEL.md) | Security model: trust assumptions, authorization matrix, threat model, audit preparation, secret handling |
| [`security/REVIEW-2026-08-28.md`](security/REVIEW-2026-08-28.md) | Point-in-time security review (historical, not an audit) |

## Specification

| Document | Purpose |
|----------|---------|
| [`spec/LIFECYCLE-SPEC.md`](spec/LIFECYCLE-SPEC.md) | Subscription lifecycle specification |

## Root documents

| Document | Purpose |
|----------|---------|
| [`../README.md`](../README.md) | Project overview (what it is, architecture, quickstart, license) |
| [`../SECURITY.md`](../SECURITY.md) | Vulnerability disclosure policy (how to report) |

## Contributing

See [`CONTRIBUTING.md`](../CONTRIBUTING.md) and the contract- and frontend-specific guides linked from it.
Start here. Documents are grouped by what you are trying to do; every Markdown file under `docs/` is linked from this page.

## Getting started

- [Onboarding: first issue to first PR](ONBOARDING.md)
- [Testnet quickstart: deploy → subscribe → charge → withdraw (10 min)](TESTNET-QUICKSTART.md)
- [Subscriber & merchant FAQ](FAQ.md)
- [Project structure](STRUCTURE.md) — what lives where in the repository
- [Glossary](GLOSSARY.md)

## Integrating as a merchant or dApp

- [Integration guide](INTEGRATION-GUIDE.md) — end-to-end developer walkthrough
- [Merchant integration cookbook](MERCHANT-INTEGRATION.md)
- [Event-driven integration cookbook](EVENT-DRIVEN-GUIDE.md)
- [Webhook reference](WEBHOOKS.md) — payloads, headers, signing, retries, and DLQ
- [Webhook receiver guide](WEBHOOK-RECEIVER-GUIDE.md) — verify, deduplicate, and acknowledge deliveries (Node.js, Python)
- [Frontend integration guide](FRONTEND.md)
- [Subscriber lifecycle guide](SUBSCRIBER-LIFECYCLE.md)
- [Daily spending limits](DAILY-LIMITS.md)
- [Multi-token architecture](MULTI-TOKEN.md)
- [Referral system](REFERRALS.md)
- [Compliance and audit trails](COMPLIANCE.md)

## Understanding the contract

- [Contract API reference](API.md)
- [Academy vesting crate](../vesting/README.md)
- [Architecture](ARCHITECTURE.md)
- [Events reference](EVENTS.md)
- [Error codes and recovery playbook](ERROR-CODES.md)
- [Batch and pagination caps](LIMITS.md)
- [`ChargeResult` wire encoding](CHARGE-RESULTS.md) and [`CancelResult` wire encoding](CANCEL-RESULTS.md)
- [Subscription lifecycle state specification](spec/LIFECYCLE-SPEC.md)
- Architecture deep-dives:
  - [Storage and TTL management](architecture/STORAGE-AND-TTL.md)
  - [Two-step authorization flows](architecture/TWO-STEP-AUTH.md)
  - [Pause lifecycle](architecture/PAUSE-LIFECYCLE.md)
  - [Authorization matrix](architecture/AUTH-MATRIX.md)
  - [Merchant freeze behaviour](architecture/MERCHANT-FREEZE.md)
  - [Plan subscriptions](architecture/PLAN-SUBSCRIPTIONS.md)
  - [`batch_charge` estimate vs live execution](architecture/BATCH-ESTIMATE-VS-LIVE.md)
- [Architecture Decision Records](adr/README.md) — why key design choices were made
- Design notes (each carries an implementation status line):
  - [Fee bounds validation](design/FEE-BOUNDS-VALIDATION.md) — partly implemented
  - [Global volume check ordering](design/GLOBAL-VOLUME-CHECK-ORDERING.md) — implemented
  - [Keeper health endpoints](design/KEEPER-HEALTH-ENDPOINTS.md) — partly implemented
  - [Correlation IDs for keeper and indexer logs](design/CORRELATION-IDS.md) — partly implemented
  - [Post-deploy smoke tests](design/POST-DEPLOY-SMOKE-TESTS.md) — partly implemented

## Running the keeper and operating a deployment

- [Operations index](operations/INDEX.md) — situation-to-runbook map, one procedure per situation
- [Keeper runbook](KEEPER.md) — runtime, flags and configuration for `keeper.ts`
- [Keeper bot operations handbook](operations/KEEPER-RUNBOOK.md)
- [Troubleshooting runbook](operations/TROUBLESHOOTING.md)
- [Two-step admin operator playbooks](operations/TWO-STEP-ADMIN-PLAYBOOKS.md)
- [Incident response runbook](operations/INCIDENT-RESPONSE-RUNBOOK.md) — severity, containment, upgrade, accounting, and communications
- [Scripts environment variable reference](SCRIPTS-ENVIRONMENT.md)
- [Scripts reference](../scripts/README.md) and [operational fixes](../scripts/README-OPERATIONAL-FIXES.md)
- [Deployment guide](DEPLOYMENT.md)
- [Mainnet deployment checklist](MAINNET-DEPLOYMENT.md)

## Frontend

- [Frontend documentation index](frontend/INDEX.md) — topic-to-document map, one owner per topic
- [Frontend architecture guide](FRONTEND.md)
- [Frontend component reference](FRONTEND-COMPONENTS.md)
- [Frontend component inventory](frontend/COMPONENTS.md)
- [UI design (Figma)](frontend/UI-DESIGN.md)

## Security

- [Security model: trust assumptions, authorization matrix, threat model, audit preparation](security/SECURITY-MODEL.md) — the single technical security document
- [Security review, 2026-08-28](security/REVIEW-2026-08-28.md) — point-in-time, historical
- Vulnerability disclosure policy: [SECURITY.md](../SECURITY.md)

## Contributing and testing

- [Contributing guide](../CONTRIBUTING.md)
- [Contributing to the contract](CONTRIBUTING-CONTRACT.md)
- [Contributing to the frontend](CONTRIBUTING-FRONTEND.md)
- [Testing guide](TESTING.md)
- [Development testing runbook](development/TESTING-RUNBOOK.md)
- [Local checks to run before a PR](development/LOCAL-CHECKS.md)
- [Security audit setup and exceptions](development/SECURITY-AUDITS.md)
- [Local development network matrix](development/NETWORK-MATRIX.md)
- [Performance benchmarking](development/PERFORMANCE-BENCHMARKING.md)
- [Changelog](../CHANGELOG.md)

## Documentation tooling

These checks keep the docs in sync with the code. Run them from the repository root unless noted; each exits non-zero on failure.

| Command | What it checks |
| --- | --- |
| `node check-doc-links.mjs` | Every relative link and `#anchor` in every Markdown file resolves; reports orphaned Markdown files (orphans under `docs/` fail — link them from this page); enforces `UPPER-KEBAB.md` filenames under `docs/` (see [CONTRIBUTING.md](../CONTRIBUTING.md#documentation-naming-convention)). |
| `node scripts/emit-caps-table.mjs --check` | [LIMITS.md](LIMITS.md) matches the constants in `contract/src/caps.rs`. Drop `--check` to print the table. |
| `node scripts/gen-undocumented-scripts.mjs --check` | The generated script-reference block in [scripts/README.md](../scripts/README.md) matches the flags and env vars the scripts read. Drop `--check` to print the block. |
| `node scripts/check-quicklinks.mjs` | The quick-link table in [scripts/README.md](../scripts/README.md) points at the correct heading anchors. |
| `node scripts/check-error-codes.mjs` | [ERROR-CODES.md](ERROR-CODES.md) lists every code in `contract/src/errors.rs`, with no duplicates. |
| `npm run check:contract-api` | [API.md](API.md) references every public `pub fn` in `contract/src/lib.rs`. |
| `cd scripts && npm run lint:duplicates` | Every script under `scripts/` parses and has no duplicate declarations, object keys, JSON keys, or duplicate value imports (baseline in `scripts/.duplicate-lint-baseline.json`). |
| `npm run check:env-docs` | Generated environment-table sections and `scripts/.env.example` match the Zod `ConfigSchema`. |

Copy-paste all of the root-level checks at once:

```bash
node check-doc-links.mjs
node scripts/emit-caps-table.mjs --check
node scripts/gen-undocumented-scripts.mjs --check
node scripts/check-quicklinks.mjs
node scripts/check-error-codes.mjs
npm run check:env-docs
npm run check:contract-api
```
