# Operations Index

Use this page to find the authoritative procedure for a given operational situation. Each row maps a symptom or task to exactly one runbook section.

If two runbooks describe the same procedure differently, the row below names which one is authoritative; the other should be treated as a summary link only.

---

## Situation → procedure table

| Situation | Go to | Authoritative runbook |
| --- | --- | --- |
| **Keeper process down / heartbeat missing** | [KeeperHeartbeatMissing](../RUNBOOK.md#keeperheartbeatmissing) | `docs/RUNBOOK.md` |
| **High charge failure rate (> 10 %)** | [KeeperHighFailureRatio](../RUNBOOK.md#keeperhighfailureratio) | `docs/RUNBOOK.md` |
| **Dead-letter queue growing** | [KeeperDLQGrowing](../RUNBOOK.md#keeperdlqgrowing) + [DLQ recovery scenario](KEEPER-RUNBOOK.md#dead-letter-queue-recovery-scenario) | `docs/RUNBOOK.md` for alert response; `KEEPER-RUNBOOK.md` for full DLQ replay |
| **RPC errors / RPC endpoint unreachable** | [KeeperRPCErrors](../RUNBOOK.md#keeperrpcerrors) + [RPC failover scenario](KEEPER-RUNBOOK.md#rpc-failover-configuration-scenario) | `docs/RUNBOOK.md` for alert response; `KEEPER-RUNBOOK.md` for failover config |
| **Fee ceiling breached / adaptive fee surge** | [KeeperFeeCeilingBreached](../RUNBOOK.md#keeperfeeceilingbreached) | `docs/RUNBOOK.md` |
| **Batch latency high (p95 > 30 s)** | [KeeperBatchSlow](../RUNBOOK.md#keeperbatchslow) | `docs/RUNBOOK.md` |
| **Keeper HA, leader election, multi-instance coordination** | [Multi-instance keeper coordination](KEEPER-RUNBOOK.md#multi-instance-keeper-coordination-scenario) | `docs/operations/KEEPER-RUNBOOK.md` |
| **Keeper deployment (single, cron, HA, Kubernetes)** | [Deployment patterns](KEEPER-RUNBOOK.md#deployment-patterns) | `docs/operations/KEEPER-RUNBOOK.md` |
| **Active exploit, unauthorized admin action, fund loss** | [SEV-1 first 15 minutes](INCIDENT-RESPONSE-RUNBOOK.md#first-15-minutes) | `docs/operations/INCIDENT-RESPONSE-RUNBOOK.md` |
| **Accounting discrepancy / isolated merchant abuse** | [SEV-2 containment](INCIDENT-RESPONSE-RUNBOOK.md#containment-procedures) | `docs/operations/INCIDENT-RESPONSE-RUNBOOK.md` |
| **Pause the contract** | [pause_contract invocation](INCIDENT-RESPONSE-RUNBOOK.md#first-15-minutes) | `docs/operations/INCIDENT-RESPONSE-RUNBOOK.md` |
| **Freeze a merchant** | [Freeze a merchant](INCIDENT-RESPONSE-RUNBOOK.md#freeze-a-merchant) | `docs/operations/INCIDENT-RESPONSE-RUNBOOK.md` |
| **Cancel or perform an emergency WASM upgrade** | [Corrective upgrade procedure](INCIDENT-RESPONSE-RUNBOOK.md#corrective-upgrade) | `docs/operations/INCIDENT-RESPONSE-RUNBOOK.md` |
| **Incident communication templates** | [Communication templates](INCIDENT-RESPONSE-RUNBOOK.md#communication-templates) | `docs/operations/INCIDENT-RESPONSE-RUNBOOK.md` |
| **Allowance failures / InsufficientAllowance (code 8)** | [Allowance Problems](TROUBLESHOOTING.md#1-allowance-problems) | `docs/operations/TROUBLESHOOTING.md` |
| **Grace period elapsed (code 9)** | [Grace Period Issues](TROUBLESHOOTING.md#2-grace-period-issues) | `docs/operations/TROUBLESHOOTING.md` |
| **Merchant frozen (code 22)** | [Merchant Pause](TROUBLESHOOTING.md#3-merchant-pause) | `docs/operations/TROUBLESHOOTING.md` |
| **Contract paused (code 18 or 30)** | [Contract Pause](TROUBLESHOOTING.md#4-contract-pause) | `docs/operations/TROUBLESHOOTING.md` |
| **Wrong network / passphrase mismatch** | [Wrong Network](TROUBLESHOOTING.md#5-wrong-network) | `docs/operations/TROUBLESHOOTING.md` |
| **Empty or missing CONTRACT_ID** | [Empty CONTRACT\_ID](TROUBLESHOOTING.md#6-empty-contract_id) | `docs/operations/TROUBLESHOOTING.md` |
| **RPC circuit breaker or rate-limit error (frontend)** | [RPC Failures](TROUBLESHOOTING.md#7-rpc-failures) | `docs/operations/TROUBLESHOOTING.md` |
| **Wallet not found / ChargeResult frontend error** | [Wallet / ChargeResult Frontend Errors](TROUBLESHOOTING.md#8-wallet--chargeresult-frontend-errors) | `docs/operations/TROUBLESHOOTING.md` |
| **Contract test time manipulation / Rust test patterns** | [Development Testing Runbook](../development/TESTING-RUNBOOK.md) | `docs/development/TESTING-RUNBOOK.md` |
| **Key rotation** | [RPC failover + env var rotation](KEEPER-RUNBOOK.md#rpc-failover-configuration-scenario) + [Incident containment](INCIDENT-RESPONSE-RUNBOOK.md#containment-procedures) | `KEEPER-RUNBOOK.md` for ops keys; `INCIDENT-RESPONSE-RUNBOOK.md` for admin keys under incident |
| **Indexer lag / backup and restore** | [Indexer Backup and Restore](INDEXER-BACKUP-RESTORE.md) | `docs/operations/INDEXER-BACKUP-RESTORE.md` |
| **Two-step admin operations (propose/commit upgrade, fee change)** | [Two-Step Admin Playbooks](TWO-STEP-ADMIN-PLAYBOOKS.md) | `docs/operations/TWO-STEP-ADMIN-PLAYBOOKS.md` |

---

## Runbook summaries

### [`docs/RUNBOOK.md`](../RUNBOOK.md) — Prometheus alert response

The first-response guide for Prometheus alerts. Covers the six named alert rules: `KeeperHeartbeatMissing`, `KeeperHighFailureRatio`, `KeeperDLQGrowing`, `KeeperRPCErrors`, `KeeperFeeCeilingBreached`, `KeeperBatchSlow`. Each entry includes the alert trigger expression, diagnosis shell commands, and resolution steps.

**Use this when:** a Prometheus/alertmanager alert fires and you need quick diagnosis steps.

### [`docs/operations/KEEPER-RUNBOOK.md`](KEEPER-RUNBOOK.md) — Keeper bot operations handbook

Comprehensive keeper operational reference. Covers pagination mechanics, monitoring metrics, health checks, deployment patterns (single, cron, HA with Redis leader election, Kubernetes), pre/post-launch checklists, and three detailed scenario walkthroughs: DLQ replay, multi-instance coordination, and RPC failover.

**Use this when:** setting up or reconfiguring a keeper deployment, handling a DLQ backlog in depth, or coordinating multiple keeper instances.

### [`docs/operations/INCIDENT-RESPONSE-RUNBOOK.md`](INCIDENT-RESPONSE-RUNBOOK.md) — Security and integrity incidents

Procedures for suspected exploits, accounting discrepancies, unauthorized admin actions, and compromised credentials. Covers severity classification, role definitions, the first-15-minutes playbook, containment (freeze merchant, cancel upgrade, corrective WASM upgrade), accounting reconciliation, recovery/closeout checklist, and communication templates.

**Use this when:** a SEV-1 or SEV-2 incident is declared, or any time you need to pause the contract, freeze a merchant, or perform an emergency upgrade.

### [`docs/operations/TROUBLESHOOTING.md`](TROUBLESHOOTING.md) — Operational error diagnosis

Diagnosis and resolution for common errors visible to operators, merchants, and support. Covers eight problem categories: allowance failures, grace period issues, merchant freeze, contract pause, wrong network, missing contract ID, RPC failures, and wallet/ChargeResult frontend errors.

**Use this when:** a user reports an error code or the frontend shows an unexpected failure and you need diagnosis steps.

### [`docs/development/TESTING-RUNBOOK.md`](../development/TESTING-RUNBOOK.md) — Contract and frontend test patterns

Developer-only guide covering Rust test patterns: ledger time manipulation, SAC mocking, TTL extension, panic testing, snapshot testing, and frontend Vitest/RTL setup. No operational CLI procedures.

**Use this when:** writing or debugging contract tests or frontend unit tests.

---

## Procedures written in exactly one place

The following procedures were historically duplicated. The table below names the single authoritative location; other mentions are summaries or cross-references only.

| Procedure | Single authoritative location |
| --- | --- |
| `pause_contract` / `unpause_contract` CLI invocation | [`INCIDENT-RESPONSE-RUNBOOK.md` § First 15 minutes](INCIDENT-RESPONSE-RUNBOOK.md#first-15-minutes) |
| DLQ inspection and replay | [`KEEPER-RUNBOOK.md` § Dead-Letter Queue Recovery](KEEPER-RUNBOOK.md#dead-letter-queue-recovery-scenario) |
| RPC health probe and failover env vars | [`KEEPER-RUNBOOK.md` § RPC Failover Configuration](KEEPER-RUNBOOK.md#rpc-failover-configuration-scenario) |
| Incident severity classification | [`INCIDENT-RESPONSE-RUNBOOK.md` § Severity and roles](INCIDENT-RESPONSE-RUNBOOK.md#severity-and-roles) |

---

## Related documentation

| Document | Purpose |
| --- | --- |
| [`docs/KEEPER.md`](../KEEPER.md) | Keeper runtime flags and configuration reference |
| [`docs/DEPLOYMENT.md`](../DEPLOYMENT.md) | Build, deploy, and keeper setup |
| [`docs/ERROR-CODES.md`](../ERROR-CODES.md) | Full error code reference with recovery pointers |
| [`docs/SCRIPTS-ENVIRONMENT.md`](../SCRIPTS-ENVIRONMENT.md) | Scripts environment variable reference |
| [`../scripts/README.md`](../../scripts/README.md) | Scripts catalog |
