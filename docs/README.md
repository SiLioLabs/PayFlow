# FlowPay Documentation

This directory contains the full technical documentation for FlowPay.

For a project overview and quick-start see the root [README.md](../README.md).

---

## Guides

| Document | Description |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System design, data model, storage strategy, and contract flow diagrams. |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Step-by-step contract deployment to Testnet and Mainnet, keeper setup, and environment variables. |
| [TESTING.md](TESTING.md) | Running the test suite, test helpers, writing new tests, and coverage areas. |
| [KEEPER.md](KEEPER.md) | Keeper deployment, `get_charges_due_between`, batch charging, grace periods, and monitoring. |
| [SUBSCRIBER-LIFECYCLE.md](SUBSCRIBER-LIFECYCLE.md) | Full subscriber journey: subscribe, pay-per-use, skip charges, refunds, pause, cancel. |
| [MERCHANT-INTEGRATION.md](MERCHANT-INTEGRATION.md) | Merchant onboarding, spending caps, revenue queries, and refund flows. |
| [UPGRADING.md](UPGRADING.md) | **Breaking changes, deprecated names, ABI changes, and migration steps per contract version.** |

## Reference

| Document | Description |
| --- | --- |
| [API.md](API.md) | Complete contract function reference — parameters, return types, auth, errors, and CLI examples. |
| [SECURITY.md](SECURITY.md) | Security model, known limitations, and vulnerability disclosure policy. |
| [STRUCTURE.md](STRUCTURE.md) | Detailed breakdown of every file and folder in the repository. |

## Scripts

| Document | Description |
| --- | --- |
| [scripts/keeper.md](scripts/keeper.md) | Keeper script setup, env vars, subscriber file format, and cron/Lambda deployment. |
| [scripts/indexer.md](scripts/indexer.md) | Event indexer, cursor management, database schema, and replay. |
| [scripts/reports.md](scripts/reports.md) | Revenue and subscriber report scripts. |
| [scripts/ops.md](scripts/ops.md) | TTL extension, whitelist management, and fee configuration. |
| [scripts/deployment.md](scripts/deployment.md) | `deploy.sh` and `migrate.sh` reference. |

---

## Changelog and Upgrade Guide

- [CHANGELOG.md](../CHANGELOG.md) — version history with all added, changed, and breaking items.
- [UPGRADING.md](UPGRADING.md) — integrator upgrade guide with breaking changes and migration steps per version.

---

## Community

- [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) — expected behavior and enforcement process.
- [SUPPORT.md](../SUPPORT.md) — where to ask questions, report bugs, and disclose security issues.
- [CONTRIBUTING.md](../CONTRIBUTING.md) — development setup and pull request process.
