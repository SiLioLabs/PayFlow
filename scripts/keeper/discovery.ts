import { existsSync } from "node:fs";
import { Address, Contract, TransactionBuilder, BASE_FEE, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  BATCH_SIZE_CEILING, CONTRACT_ID, DEFAULT_BATCH_SIZE, DRY_RUN, ENV_BATCH_SIZE,
  INDEXER_DB_PATH, INTERVAL_SECONDS, KEEPER_PUBLIC_KEY, NETWORK_PASSPHRASE,
  server, log, logger, addressVal,
} from "./runtime.js";
import type { CandidateRecord } from "../lib/dry-run-stats.js";
import type { DatabaseSync } from "node:sqlite";

export interface AdditionalSubscription {
  user: string;
  id: bigint;
  nextChargeAt: number;
  amount: bigint;
}

export interface AdditionalSubscriptionDiscovery {
  checked: number;
  ready: AdditionalSubscription[];
  outcomes: CandidateRecord[];
  errors: string[];
  nextDueAt: number | null;
}

const ADDITIONAL_SUBSCRIPTION_PAGE_SIZE = 50;
let warnedMissingIndexerDb = false;

/** Find subscribers with a historical by-ID creation event in the indexer DB. */
export function findAdditionalSubscriptionUsers(db: DatabaseSync): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT address
       FROM events
       WHERE event_name = 'sub_id_created' AND address <> ''
       ORDER BY address`,
    )
    .all() as Array<{ address: string }>;
  return rows.map(({ address }) => address);
}

async function readAdditionalSubscriptionUsers(): Promise<string[]> {
  if (!existsSync(INDEXER_DB_PATH)) {
    if (!warnedMissingIndexerDb) {
      logger.warn("Indexer database is unavailable; by-ID subscription discovery is disabled", {
        path: INDEXER_DB_PATH,
      });
      warnedMissingIndexerDb = true;
    }
    return [];
  }

  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(INDEXER_DB_PATH, { readOnly: true });
  try {
    return findAdditionalSubscriptionUsers(db);
  } finally {
    db.close();
  }
}

async function simulateView(
  method: string,
  ...args: xdr.ScVal[]
): Promise<xdr.ScVal | null> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);
  return (result as { result?: { retval?: xdr.ScVal } }).result?.retval ?? null;
}

async function getAdditionalSubscriptionIds(user: string): Promise<bigint[]> {
  const ids: bigint[] = [];
  let from = 1n;
  while (true) {
    const retval = await simulateView(
      "get_subscription_ids",
      nativeToScVal(Address.fromString(user), { type: "address" }),
      nativeToScVal(from, { type: "u64" }),
      nativeToScVal(ADDITIONAL_SUBSCRIPTION_PAGE_SIZE, { type: "u32" }),
    );
    if (!retval) break;
    const values = retval.vec();
    if (!values) throw new Error("get_subscription_ids returned a non-vector");
    const page = values.map((value) => BigInt(value.u64().toString()));
    ids.push(...page.filter((id) => id > 0n));
    if (page.length < ADDITIONAL_SUBSCRIPTION_PAGE_SIZE) break;
    from = page[page.length - 1] + 1n;
  }
  return ids;
}

interface SubscriptionByIdState {
  active: boolean;
  paused: boolean;
  amount: bigint;
}

function subscriptionField(
  retval: xdr.ScVal,
  fieldName: string,
): xdr.ScVal | undefined {
  const entry = retval
    .map()
    ?.find((candidate) => candidate.key().sym().toString() === fieldName);
  return entry?.val();
}

async function getSubscriptionById(
  user: string,
  id: bigint,
): Promise<SubscriptionByIdState | null> {
  const retval = await simulateView(
    "get_subscription_by_id",
    nativeToScVal(Address.fromString(user), { type: "address" }),
    nativeToScVal(id, { type: "u64" }),
  );
  if (!retval || retval.switch().name === "scvVoid") return null;

  const active = subscriptionField(retval, "active");
  const paused = subscriptionField(retval, "paused");
  const amount = subscriptionField(retval, "amount");
  if (!active || !paused || !amount) {
    throw new Error("get_subscription_by_id returned an unexpected subscription");
  }
  return {
    active: active.b(),
    paused: paused.b(),
    amount: BigInt(amount.i128().toString()),
  };
}

async function getNextChargeAtById(
  user: string,
  id: bigint,
): Promise<number | null> {
  const retval = await simulateView(
    "next_charge_at_by_id",
    nativeToScVal(Address.fromString(user), { type: "address" }),
    nativeToScVal(id, { type: "u64" }),
  );
  if (!retval || retval.switch().name === "scvVoid") return null;
  return Number(retval.u64());
}

async function getGracePeriod(): Promise<number> {
  const retval = await simulateView("get_grace_period");
  if (!retval) throw new Error("get_grace_period returned no value");
  return Number(retval.u64());
}

function addSkippedOutcome(
  result: AdditionalSubscriptionDiscovery,
  user: string,
  id: bigint,
  reason: string,
): void {
  result.outcomes.push({
    user,
    subscriptionId: id.toString(),
    result: reason,
    amountStroops: "0",
  });
}

/** Order eligible IDs by their next charge time, with stable tie-breakers. */
export function orderAdditionalSubscriptions(
  subscriptions: AdditionalSubscription[],
): AdditionalSubscription[] {
  return [...subscriptions].sort(
    (a, b) =>
      a.nextChargeAt - b.nextChargeAt ||
      a.user.localeCompare(b.user) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * Discover and schedule active by-ID subscriptions using indexed creation
 * events to find owners, then contract views for their allocated IDs/state.
 */
export async function discoverAdditionalSubscriptions(
  nowSeconds: number,
): Promise<AdditionalSubscriptionDiscovery> {
  const result: AdditionalSubscriptionDiscovery = {
    checked: 0,
    ready: [],
    outcomes: [],
    errors: [],
    nextDueAt: null,
  };
  const users = await readAdditionalSubscriptionUsers();
  if (users.length === 0) return result;

  let gracePeriod: number;
  try {
    gracePeriod = await getGracePeriod();
  } catch (error) {
    result.errors.push(
      `get_grace_period for by-ID subscriptions failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return result;
  }

  for (const user of users) {
    let ids: bigint[];
    try {
      ids = await getAdditionalSubscriptionIds(user);
    } catch (error) {
      result.errors.push(
        `get_subscription_ids failed for ${user}: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }

    for (const id of ids) {
      result.checked++;
      try {
        const subscription = await getSubscriptionById(user, id);
        if (!subscription) {
          addSkippedOutcome(result, user, id, "NoSubscription");
          continue;
        }
        if (!subscription.active) {
          addSkippedOutcome(result, user, id, "Inactive");
          continue;
        }
        if (subscription.paused) {
          addSkippedOutcome(result, user, id, "Paused");
          continue;
        }

        const nextChargeAt = await getNextChargeAtById(user, id);
        if (nextChargeAt === null) {
          addSkippedOutcome(result, user, id, "NoSubscription");
        } else if (nowSeconds < nextChargeAt) {
          result.nextDueAt =
            result.nextDueAt === null
              ? nextChargeAt
              : Math.min(result.nextDueAt, nextChargeAt);
          addSkippedOutcome(result, user, id, "NotDue");
        } else if (nowSeconds > nextChargeAt + gracePeriod) {
          addSkippedOutcome(result, user, id, "GracePeriodElapsed");
        } else {
          result.ready.push({
            user,
            id,
            nextChargeAt,
            amount: subscription.amount,
          });
        }
      } catch (error) {
        result.errors.push(
          `By-ID subscription ${user}/${id} discovery failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  result.ready = orderAdditionalSubscriptions(result.ready);
  return result;
}

// ── Contract Reads ───────────────────────────────────────────────────────────

export async function getSubscriberCount(): Promise<number> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_subscriber_count"))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return 0;

  return Number(retval.u64());
}

/**
 * Read the contract's current `get_max_batch_size()` — the on-chain cap for
 * `batch_charge()` calls. Defaults to 50 on-chain but is admin-configurable
 * up to `MAX_BATCH_SIZE_CEILING` (200) via `set_max_batch_size`.
 *
 * Throws on any RPC/simulation failure so callers can fall back explicitly
 * rather than silently treating an unreadable value as "no limit".
 */
async function getMaxBatchSize(): Promise<number> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_max_batch_size"))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) throw new Error("get_max_batch_size returned no value");

  return retval.u32();
}

/**
 * Resolve the effective legacy-paging BATCH_SIZE for this run.
 *
 * Starts from the operator-supplied BATCH_SIZE (or the 50-subscriber
 * fallback default) and clamps it down to the live on-chain max reported by
 * `get_max_batch_size()`, so BATCH_SIZE can never exceed what the contract
 * will actually accept — regardless of what config.ts allowed through (up to
 * the shared 200 ceiling). If the RPC read fails (network issue, contract not
 * yet deployed, etc.), falls back to the env override / default value
 * un-narrowed, still bounded by BATCH_SIZE_CEILING.
 */
export async function resolveBatchSize(): Promise<number> {
  let onChainMax: number | undefined;

  try {
    onChainMax = await getMaxBatchSize();
  } catch (err) {
    log(
      DRY_RUN,
      `WARNING: could not read on-chain get_max_batch_size (${err instanceof Error ? err.message : err}); ` +
        `using ${ENV_BATCH_SIZE ?? DEFAULT_BATCH_SIZE} as the clamp`,
    );
  }

  return resolveEffectiveBatchSize(ENV_BATCH_SIZE, onChainMax);
}

/**
 * The pure part of the batch-size resolution: narrow the operator-supplied
 * value to the live on-chain maximum, and clamp the result to the range the
 * contract accepts (1..200).
 *
 * An unknown on-chain maximum (`undefined`, 0, or a failed read) leaves the
 * operator value un-narrowed, still bounded by the ceiling.
 */
export function resolveEffectiveBatchSize(
  envBatchSize: number | undefined,
  onChainMax: number | undefined,
): number {
  let effective =
    envBatchSize && envBatchSize > 0 ? envBatchSize : DEFAULT_BATCH_SIZE;

  if (onChainMax && onChainMax > 0) {
    effective = Math.min(effective, onChainMax);
  }

  return Math.min(BATCH_SIZE_CEILING, Math.max(1, effective));
}

export async function getSubscriberPage(offset: number, limit: number): Promise<string[]> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_subscriber_page",
        nativeToScVal(offset, { type: "u64" }),
        nativeToScVal(limit, { type: "u32" }),
      ),
    )
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return [];

  const vec =
    typeof (retval as any).vec === "function"
      ? ((retval as any).vec() as xdr.ScVal[])
      : ((retval as any)._value?.vec as xdr.ScVal[] | undefined);

  if (!Array.isArray(vec)) return [];

  return vec.map((item: xdr.ScVal) => Address.fromScVal(item).toString());
}

/** Page size for `get_charges_due_between`. Matches the contract's cap (50). */
const WINDOW_PAGE_LIMIT = 50;

/** Index pages scanned per scheduling decision, so a huge index cannot stall the loop. */
const SCHEDULE_SCAN_MAX_PAGES = Math.max(Number(process.env.SCHEDULE_SCAN_MAX_PAGES) || 20, 1);

/**
 * One bounded page of `get_charges_due_between(from, to, offset, limit)`.
 * Returns the subscribers whose next charge falls in `[from, to]` (unix seconds),
 * each with that due timestamp.
 */
async function getChargesDueBetween(
  from: number,
  to: number,
  offset: number,
  limit: number,
): Promise<Array<{ user: string; dueAt: number }>> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_charges_due_between",
        nativeToScVal(from, { type: "u64" }),
        nativeToScVal(to, { type: "u64" }),
        nativeToScVal(offset, { type: "u64" }),
        nativeToScVal(limit, { type: "u32" }),
      ),
    )
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return [];

  const entries = retval.vec() ?? [];
  return entries.map((entry: xdr.ScVal) => {
    // Each entry is a `(Address, u64)` tuple, encoded as a two-element vec.
    const parts = entry.vec();
    if (!parts || parts.length !== 2) {
      throw new Error("Unexpected get_charges_due_between entry shape");
    }
    return {
      user: Address.fromScVal(parts[0]).toString(),
      dueAt: Number(parts[1].u64()),
    };
  });
}

/**
 * Seconds until the earliest subscription due inside the next `INTERVAL_SECONDS`
 * window, or `null` when nothing is due there (or the page budget ran out first).
 *
 * The loop uses this only to wake up sooner than the fixed interval. The interval
 * remains the ceiling, so the keeper still runs at least every `INTERVAL_SECONDS`.
 */
export async function secondsUntilNextDue(nowSec: number): Promise<number | null> {
  const windowEnd = nowSec + INTERVAL_SECONDS;
  const slots = await getSubscriberCount();
  let earliest: number | null = null;
  let offset = 0;
  for (let page = 0; page < SCHEDULE_SCAN_MAX_PAGES && offset < slots; page++) {
    const due = await getChargesDueBetween(nowSec, windowEnd, offset, WINDOW_PAGE_LIMIT);
    for (const { dueAt } of due) {
      if (earliest === null || dueAt < earliest) earliest = dueAt;
    }
    offset += WINDOW_PAGE_LIMIT;
  }
  return earliest === null ? null : Math.max(earliest - nowSec, 1);
}

export async function getSubscriptionAmount(user: string): Promise<bigint | null> {
  try {
    const contract = new Contract(CONTRACT_ID);
    const account = await server.getAccount(user).catch(() => null);
    if (!account) return null;

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_subscription", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await server.simulateTransaction(tx);
    if ("error" in result) return null;

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result
      ?.retval;
    if (!retval || retval.switch().name === "scvVoid") return null;

    for (const entry of retval.map() ?? []) {
      const key = entry.key().sym().toString();
      const val = entry.val();
      if (key === "amount") {
        return BigInt(val.i128().toString());
      }
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Check whether the contract is paused.
 * In dry-run mode, the estimate function doesn't check pause state,
 * so we surface it separately.
 */
export async function isContractPaused(): Promise<boolean> {
  try {
    const contract = new Contract(CONTRACT_ID);
    const account = await server.getAccount(KEEPER_PUBLIC_KEY);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("is_contract_paused"))
      .setTimeout(30)
      .build();

    const result = await server.simulateTransaction(tx);
    if ("error" in result) return false;

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result
      ?.retval;
    return retval?.b() ?? false;
  } catch {
    return false;
  }
}

