# Performance Benchmarking Guide

The FlowPay contract ships a benchmark suite in [`contract/src/test/bench.rs`](../../contract/src/test/bench.rs) that measures the Soroban CPU-instruction and memory cost of the core entry points and scan paths. This guide explains how to run those benchmarks, how to read the numbers they print, what each existing benchmark actually measures, how to catch a performance regression, and how to add a new benchmark.

For day-to-day unit testing (not performance), see [`docs/TESTING.md`](../TESTING.md). For the Rust/Soroban contribution workflow in general, see [`docs/CONTRIBUTING-CONTRACT.md`](../CONTRIBUTING-CONTRACT.md#benchmarks).

---

## Table of Contents

- [How to Run the Benchmarks](#how-to-run-the-benchmarks)
- [Interpreting Results](#interpreting-results)
- [Existing Benchmarks](#existing-benchmarks)
- [Regression Detection](#regression-detection)
- [Adding a New Benchmark](#adding-new-benchmarks)
- [Regression gating](#regression-gating)
- [Profiling release WASM size](#profiling-release-wasm-size)

---

## How to Run the Benchmarks

The benchmarks are ordinary `#[test]` functions gated by `#![cfg(test)]` at the top of `bench.rs`, so they run through `cargo test` — there's no separate benchmark harness to install.

```bash
cd contract
cargo test -p flowpay --features bench bench -- --nocapture
```

- `--features bench` enables the benchmark module. Soroban test utilities are already pulled in as a dev-dependency for `cargo test`.
- `bench` filters to benchmark test functions whose name contains `bench`.
- `-- --nocapture` tells the Rust test harness to print `println!` output even for passing tests — without it, Cargo swallows stdout for green tests and you won't see the instruction counts.

### Expected output format

Running the command above produces one block per benchmark plus the standard `cargo test` summary:

```text
running 5 tests

[bench_charge]
  CPU Instructions : 508118
  Memory Bytes     : 79338

[bench_charge_vs_subscribe_ratio]
  subscribe() CPU  : 261022
  charge()    CPU  : 508118
  ratio (charge/subscribe) : 1.95

[bench_pay_per_use]
  CPU Instructions : 530622
  Memory Bytes     : 86189
test bench::bench_charge ... ok
test bench::bench_pay_per_use ... ok

[bench_subscribe]
  CPU Instructions : 261022
  Memory Bytes     : 45019
test bench::bench_charge_vs_subscribe_ratio ... ok
test bench::bench_subscribe ... ok

[bench_batch_charge_10_users]
  CPU Instructions : 6706059
  Memory Bytes     : 1304444
test bench::bench_batch_charge_10_users ... ok

test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 218 filtered out; finished in 0.53s
```

This is real output from a local run (Rust 1.95.0, `soroban-sdk` 21.7.7). Test execution is multi-threaded by default, so the blocks may interleave in a different order on your machine — that's harmless; each block is self-contained and labeled with the benchmark's function name.

Each benchmark also writes a JSON snapshot to `contract/test_snapshots/bench/<name>.1.json` (a full ledger-state dump used for deeper diffing — see [Snapshot files](../TESTING.md#snapshot-files) in the testing guide). These are committed to the repo; a snapshot diff is a signal worth looking at, but the printed CPU/memory numbers above are the primary signal for performance work.

To run a single benchmark:

```bash
cargo test --features testutils bench_charge -- --nocapture
```

---

## Interpreting Results

Each benchmark prints two numbers:

- **CPU Instructions** — the number of CPU instructions the Soroban host metered for the measured call, read via `env.budget().cpu_instruction_cost()`. This is the same unit Soroban uses to enforce the network's per-transaction resource limits (currently on the order of 100M instructions per transaction on Stellar mainnet/testnet) and the same unit `soroban contract invoke` reports as `cpu instructions` after a real invocation. Lower is better — it means the function does less computational work and leaves more of the transaction's resource budget for whatever else shares the transaction (e.g., other operations in `batch_charge`).
- **Memory Bytes** — the peak memory the host allocated for the call, read via `env.budget().memory_bytes_cost()`. This tracks heap allocations inside the WASM guest (Soroban SDK collections, temporary buffers, etc.), not the size of ledger entries written. Soroban also enforces a per-transaction memory ceiling, so this number matters for the same "shared budget" reason as CPU instructions.

### What "good" looks like

There's no universal "good" number — it depends entirely on what the function does. What you're actually watching for is:

1. **Comparative stability.** The same function, called the same way, should produce (approximately) the same instruction count on every run — Soroban's budget metering is deterministic given deterministic inputs, so unlike wall-clock benchmarks, there's no run-to-run noise to average out. If a number changes between two runs of the _same_ code, something is non-deterministic (e.g., iterating a `Map` whose insertion order affects iteration) and worth investigating on its own.
2. **Proportionality to work done.** `batch_charge()` over 10 users measured at 6,706,059 instructions is roughly 13× `charge()`'s 508,118 — i.e., a bit more than linear in user count, since batch overhead (loading the subscriber list, one shared transaction context) is amortized but per-user work (storage read/write, token transfer, event emission) dominates. If a future change made `batch_charge` scale _worse_ than linear with subscriber count, that would be a red flag independent of any fixed baseline.
3. **Headroom under the enforced threshold.** `bench.rs` asserts each measured call stays under a `MAX_*_INSTRUCTIONS` constant (see below). As long as you're comfortably under threshold with margin, you're "good"; crossing it fails the test outright.

### Actual measured baselines vs. the threshold constants

Running the suite locally produced instruction counts substantially **lower** than the `MAX_*_INSTRUCTIONS` threshold constants defined at the top of `bench.rs` (those constants were set with ~10% headroom over baselines recorded against an earlier SDK snapshot per the file's own doc comment). Concretely:

| Function                    | Measured CPU | Threshold constant (`bench.rs`)            | Headroom |
| --------------------------- | ------------ | ------------------------------------------ | -------- |
| `subscribe()`               | 261,022      | `MAX_SUBSCRIBE_INSTRUCTIONS` = 4,620,000   | ~17.7×   |
| `charge()`                  | 508,118      | `MAX_CHARGE_INSTRUCTIONS` = 4,180,000      | ~8.2×    |
| `pay_per_use()`             | 530,622      | `MAX_PAY_PER_USE_INSTRUCTIONS` = 3,960,000 | ~7.5×    |
| `batch_charge()` (10 users) | 6,706,059    | `MAX_BATCH_10_INSTRUCTIONS` = 30,800,000   | ~4.6×    |

This gap is expected and not a bug: the threshold constants exist to catch _regressions_, not to track the current number tightly. They were set generously so ordinary feature work doesn't spuriously fail. If you're doing dedicated optimization work, use the **actual measured numbers** in the table above as your working baseline, not the threshold constants — the thresholds only tell you the outer bound before the benchmark test fails.

> Numbers on your machine may differ slightly by Soroban SDK / `soroban-env-host` patch version. Always treat "the number this exact benchmark printed on `master` before your change" as the ground truth for regression comparisons (see [Regression Detection](#regression-detection)), not the numbers hardcoded in this document.

---

## Existing Benchmarks

### Merchant ranking scan bound

`get_top_merchants_by_subs(limit)` reads no more than 100 entries from the
merchant index per call, even when the index contains 200 or 1,000 merchants.
This keeps per-call scan work bounded; for an index larger than 100, the result
is the ranking within the first 100 indexed merchants, not a global ranking.
The index currently has no cursor-based ranking endpoint, so callers needing a
global ranking must fetch merchant counts in bounded pages and combine them
off-chain.

The benchmarks below create 50, 200, and 1,000 indexed merchants, then measure
the same top-10 query. Setup cost is excluded from the measurement. Run them
with:

```bash
cargo test -p flowpay --features bench bench_get_top_merchants_by_subs -- --nocapture
```

| Index entries | Maximum entries scanned | CPU instructions | Memory bytes | Threshold |
| -------------:| -----------------------: | ---------------: | -----------: | --------: |
| 50 | 50 | Record from benchmark run | Record from benchmark run | 11,100,000 |
| 200 | 100 | Record from benchmark run | Record from benchmark run | 11,100,000 |
| 1,000 | 100 | Record from benchmark run | Record from benchmark run | 11,100,000 |

These are deterministic Soroban costs for the checked-in benchmark fixture and
SDK version. Update the measured cells after running the benchmark when this
query changes.

### `bench_subscribe`

Measures a single `subscribe()` call for a brand-new user against a freshly funded token balance and approval. This is close to the cheapest possible `subscribe()` call — no existing subscription, no referral, no trial. Measured: **261,022 CPU instructions / 45,019 memory bytes**.

### `bench_charge`

Subscribes a user, advances the ledger timestamp past the billing interval, then measures a single `charge()` call. This is the recurring-billing hot path a keeper calls once per subscriber per cycle (see [`docs/KEEPER.md`](../KEEPER.md)). Measured: **508,118 CPU instructions / 79,338 memory bytes** — about 1.95× the cost of `subscribe()`, since `charge()` does everything `subscribe()`'s storage writes imply plus a token transfer and fee computation.

### `bench_pay_per_use`

Subscribes a user (a subscription must exist), then measures a single `pay_per_use()` call for an ad-hoc charge outside the regular billing interval. Measured: **530,622 CPU instructions / 86,189 memory bytes** — comparable to `charge()`, since the underlying charge-execution path (`charge_exec.rs`) is shared.

### `bench_batch_charge_10_users`

Subscribes 10 independent users (all due for billing), advances the ledger past every interval, then measures one `batch_charge()` call across all 10. Verifies all 10 results are `ChargeResult::Charged` (i.e., the benchmark also asserts correctness, not just cost). Measured: **6,706,059 CPU instructions / 1,304,444 memory bytes** — this is the number to watch if you're evaluating "how many subscribers can one `batch_charge` transaction realistically cover" for keeper batch-sizing (see [`docs/KEEPER.md`](../KEEPER.md) and the configurable max batch size).

### `bench_charge_vs_subscribe_ratio`

Not a standalone cost measurement — a **relative regression guard**. It measures `subscribe()` and `charge()` in the same environment and asserts `charge_cpu <= subscribe_cpu * 3`. The intent is to catch a change that makes `charge()` disproportionately expensive relative to `subscribe()` even if both individually stay under their absolute thresholds. Measured ratio: **1.95×** (well under the 3× ceiling).

### Batch and scan paths

These benchmarks cover the remaining batch entrypoints and the subscriber-index scan, including its worst case. Each one also asserts the call did what it should, then fails with `<bench> CPU (<n>) exceeds budget threshold (<budget>)` when the measured cost goes over its pinned constant.

| Benchmark | Measures | Threshold constant (`bench.rs`) |
| --------- | -------- | ------------------------------- |
| `bench_batch_cancel_25_users` | `batch_cancel()` over the max batch of 25 active subscribers | `MAX_BATCH_CANCEL_25_INSTRUCTIONS` = 20,000,000 |
| `bench_batch_pause_subscriptions_25_users` | `batch_pause_subscriptions()` over 25 active subscribers | `MAX_BATCH_PAUSE_25_INSTRUCTIONS` = 16,000,000 |
| `bench_get_next_charge_batch_dense_50` | `get_next_charge_batch(0, 50)` with every slot live and due | `MAX_NEXT_CHARGE_BATCH_DENSE_50_INSTRUCTIONS` = 8,000,000 |
| `bench_get_next_charge_batch_sparse_50` | Worst-case sparse index: 49 of 50 scanned slots tombstoned | `MAX_NEXT_CHARGE_BATCH_SPARSE_50_INSTRUCTIONS` = 8,000,000 |
| `bench_transfer_subscription` | One `transfer_subscription()` to a fresh address | `MAX_TRANSFER_SUBSCRIPTION_INSTRUCTIONS` = 1,200,000 |

These thresholds are provisional. They were sized from the existing per-user baselines (about 886k instructions per user in `batch_charge`) with headroom. Each benchmark prints its measured CPU, memory and budget. Re-pin a constant to the measured value plus about 15% once it has been recorded on the current SDK, following the re-pinning notes at the top of `bench.rs`.

---

## Regression Detection

Because the benchmarks are deterministic given the same code and SDK version, comparing two runs is a matter of comparing two sets of printed numbers — no statistical noise-averaging required.

### Manual comparison (before/after a change)

1. On a clean `master` checkout (or before your change), capture a baseline:
   ```bash
   cd contract
   cargo test --features testutils bench -- --nocapture > /tmp/bench-before.txt
   ```
2. Apply your change, then capture a second run:
   ```bash
   cargo test --features testutils bench -- --nocapture > /tmp/bench-after.txt
   ```
3. Diff the two:
   ```bash
   grep -A2 '^\[bench_' /tmp/bench-before.txt > /tmp/before-numbers.txt
   grep -A2 '^\[bench_' /tmp/bench-after.txt  > /tmp/after-numbers.txt
   diff /tmp/before-numbers.txt /tmp/after-numbers.txt
   ```
4. Any changed `CPU Instructions` or `Memory Bytes` line is a candidate regression (or improvement). Ask: is this shift explained by an intentional change to that function's logic? If yes, it's expected — update the baselines table in this doc and in [`docs/CONTRIBUTING-CONTRACT.md`](../CONTRIBUTING-CONTRACT.md#benchmarks) if the shift exceeds ~5%. If the change touched an unrelated part of the contract, treat it as a real regression and investigate (a shared helper got more expensive, an extra storage read was introduced, etc.).

### What counts as a regression vs. noise

Because Soroban's budget metering is deterministic (not wall-clock timing), there is no "run it 10 times and average" step — the same inputs against the same compiled contract produce the same instruction count every time. If two runs of _identical_ code produce different numbers, that itself is a bug worth investigating (usually nondeterministic iteration order over an unordered collection), not something to average away.

A meaningful regression is any increase not explained by an intentional feature change, especially in `charge()` or `batch_charge()` since those run on every keeper billing cycle across every active subscriber — a regression there multiplies across the whole subscriber base, unlike a one-time `subscribe()` cost.

### Comparing against a committed baseline

Keep the "Actual measured baselines" table in this document current. When you deliberately shift a baseline by more than ~5%, update:

1. This table.
2. The baselines table in [`docs/CONTRIBUTING-CONTRACT.md`](../CONTRIBUTING-CONTRACT.md#benchmarks).
3. The `MAX_*_INSTRUCTIONS` constants in `bench.rs` if the new number no longer leaves reasonable headroom under the threshold.

---

## Adding New Benchmarks

Use this template — it mirrors the existing benchmarks' structure so results stay comparable across the suite.

```rust
// contract/src/test/bench.rs

/// Measures the instruction cost of a single `my_function()` call.
///
/// Baseline (YYYY-MM-DD):
///   CPU Instructions : <fill in after first run>
///   Memory Bytes     : <fill in after first run>
#[test]
fn bench_my_function() {
    let (env, contract_id, token_addr, user, merchant) = bench_setup();
    let client = FlowPayClient::new(&env, &contract_id);

    // ── Arrange any state your function needs, unmeasured ──────────────────
    client.subscribe(&user, &merchant, &5_0000000, &86400, &token_addr, &None, &None);

    // Reset budget immediately before the call under measurement — anything
    // before this line is setup cost and must not be counted.
    env.budget().reset_unlimited();

    client.my_function(&user);

    let cpu = env.budget().cpu_instruction_cost();
    let mem = env.budget().memory_bytes_cost();

    env.budget().reset_default();

    println!("\n[bench_my_function]");
    println!("  CPU Instructions : {}", cpu);
    println!("  Memory Bytes     : {}", mem);

    assert!(cpu > 0, "my_function() must consume CPU instructions");
    assert!(mem > 0, "my_function() must consume memory");
    assert!(
        cpu <= MAX_MY_FUNCTION_INSTRUCTIONS,
        "my_function() CPU ({}) exceeds budget threshold ({})",
        cpu,
        MAX_MY_FUNCTION_INSTRUCTIONS
    );
}
```

Steps:

1. Add the `#[test]` function to `contract/src/test/bench.rs`, following the template above.
2. Reuse the shared `bench_setup()` (or `add_funded_user()`) helper rather than hand-rolling environment setup — this keeps every benchmark's baseline environment identical.
3. Call `env.budget().reset_unlimited()` **immediately before** the call you're measuring, and `env.budget().reset_default()` immediately after reading the cost — anything outside that window pollutes the measurement with setup cost.
4. Run it once with `cargo test --features testutils bench_my_function -- --nocapture` to get the actual baseline number, then fill in the doc comment and add a `MAX_MY_FUNCTION_INSTRUCTIONS` constant near the top of the file with ~10% headroom over the measured value.
5. Add the new benchmark's baseline to the tables in this document and in [`docs/CONTRIBUTING-CONTRACT.md`](../CONTRIBUTING-CONTRACT.md#benchmarks).

---

## Regression gating

There is no automated benchmark gate. `cargo test` already includes the benchmark tests, so a benchmark that exceeds its `MAX_*_INSTRUCTIONS` threshold fails a local `cargo test` run as a normal test failure. To see the CPU/memory numbers for every benchmark, run:

```bash
cd contract
cargo test --features testutils bench -- --nocapture
```

Failing on any regression (rather than only on crossing the absolute threshold) would require persisting the previous run's numbers and diffing against them — that isn't implemented today. The [Regression Detection](#regression-detection) manual comparison above is the logic you'd automate.

---

## Profiling release WASM size

The size guard ([`contract/scripts/check-wasm-size.mjs`](../../contract/scripts/check-wasm-size.mjs)) answers "does the artifact fit?"; it does not say what occupies it. The CPU/memory benchmarks above measure runtime cost and say nothing about artifact size. To find the remaining bytes, profile the **release WASM** itself.

### Commands

From the repository root, build the same artifact the deploy pipeline uploads:

```bash
stellar contract build
# artifact: target/wasm32v1-none/release/flowpay.wasm
node contract/scripts/check-wasm-size.mjs   # prints bytes, 128 KiB limit and headroom
```

Profile it with `twiggy` (works directly on WASM and attributes bytes to functions/sections):

```bash
cargo install twiggy
twiggy top -n 20 --whitespace target/wasm32v1-none/release/flowpay.wasm
twiggy paths target/wasm32v1-none/release/flowpay.wasm | head -n 40   # optional: call paths to a hot symbol
```

Or, if you prefer Rust symbol-level data, use `cargo bloat` from the contract crate:

```bash
cd contract
cargo install cargo-bloat
cargo bloat --release --target wasm32v1-none -n 20
cargo bloat --release --target wasm32v1-none -n 20 --crates   # optional: crate-level rollup
```

Use the same tool, commit and SDK versions for before/after comparisons; `twiggy` bytes and `cargo bloat` symbol sizes are different units and must not be mixed in one table.

### Where to publish the top 20

Paste the full 20-row output into the blank template below **in this file** and include the same table in the PR description. Record the tool version, commit SHA, artifact byte count and headroom from the size guard alongside it so a later maintainer can reproduce the measurement. Do not replace the template with a claim that has no command output behind it.

### Low-risk reduction options to evaluate first

Apply one at a time and re-run both the profiler and the size guard:

1. **Shared helper dedupe.** When the same validation, arithmetic or event-building sequence is inlined into several entrypoints, extract one helper and call it from all of them. Check the top-20 list again to confirm the duplicated symbols actually shrank.
2. **`#[inline(never)]` on cold paths.** Mark admin/upgrade/migration/diagnostic functions that are rarely invoked so the optimizer stops duplicating their bodies into hot paths. Re-measure: it can remove code from hot entrypoints but may add call overhead and a separate copy of the cold body.
3. **Remove format-heavy panics.** Avoid `panic!("... {}", value)` and `format!` in contract paths — they pull formatting machinery into the WASM. Use typed `env.panic_with_error(ContractError::...)` from the existing catalog in [`docs/ERROR-CODES.md`](../ERROR-CODES.md) and keep the user-facing wording in `frontend/src/utils/errors.ts`. This preserves the wire code and the customer-facing message.

### No change applied in this change

This section was added without a local profile: `stellar`, `twiggy` and `cargo-bloat` were not run here, so no top-20 contributors, artifact-size delta or before/after numbers are claimed. No contract code was changed to shrink the artifact — each option above changes generated code and would need a fresh size report plus the normal contract checks before merge. Adding a guard and a documented procedure is behaviour-neutral; applying an unmeasured reduction is not, so none was applied.

### WASM size profile results (fill after running the commands)

- Date / commit SHA:
- Tool and version (`twiggy` / `cargo bloat`):
- `stellar --version` / SDK version:
- Artifact path, bytes and headroom from `check-wasm-size.mjs`:
- Exact command:

| Rank | Contributor (symbol / path) | Bytes | % of artifact | Notes / candidate reduction |
| ---- | --------------------------- | ----- | ------------- | --------------------------- |
| 1    |                             |       |               |                             |
| 2    |                             |       |               |                             |
| 3    |                             |       |               |                             |
| 4    |                             |       |               |                             |
| 5    |                             |       |               |                             |
| 6    |                             |       |               |                             |
| 7    |                             |       |               |                             |
| 8    |                             |       |               |                             |
| 9    |                             |       |               |                             |
| 10   |                             |       |               |                             |
| 11   |                             |       |               |                             |
| 12   |                             |       |               |                             |
| 13   |                             |       |               |                             |
| 14   |                             |       |               |                             |
| 15   |                             |       |               |                             |
| 16   |                             |       |               |                             |
| 17   |                             |       |               |                             |
| 18   |                             |       |               |                             |
| 19   |                             |       |               |                             |
| 20   |                             |       |               |                             |

---

## Related

- [`contract/src/test/bench.rs`](../../contract/src/test/bench.rs) — the benchmark suite itself
- [`docs/TESTING.md`](../TESTING.md) — general test suite guide, including snapshot files
- [`docs/CONTRIBUTING-CONTRACT.md`](../CONTRIBUTING-CONTRACT.md#benchmarks) — contribution checklist requirement to run benchmarks when touching hot-path functions
- [`docs/development/LOCAL-CHECKS.md`](LOCAL-CHECKS.md) — local checks to run before opening a PR
