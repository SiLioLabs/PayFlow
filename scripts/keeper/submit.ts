import { assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { Contract, Keypair, TransactionBuilder, BASE_FEE, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  CONTRACT_ID, KEEPER_PUBLIC_KEY, KEEPER_SECRET, NETWORK_PASSPHRASE,
  server, addressVal, decodeEnumVec, writeDlqEntry,
} from "./runtime.js";
import {
  recordBatchCharge,
  recordChargeResults,
  recordSubscriptionChargeResults,
} from "../metrics-server.js";
import { getSubscriptionAmount } from "./discovery.js";
import type { AdditionalSubscription } from "./discovery.js";
import { tallyChargeResults } from "../lib/dry-run-stats.js";
import type { CandidateRecord } from "../lib/dry-run-stats.js";

// ── Batch Charge Simulation (Dry-Run) ────────────────────────────────────────

interface DryRunPageResult {
  checked: number;
  wouldCharge: number;
  totalVolume: bigint;
  skipCounts: Record<string, number>;
  candidates: CandidateRecord[];
  errors: string[];
}

/**
 * Simulate a batch charge using get_batch_charge_estimate.
 * No transaction is submitted — no on-chain state changes.
 */
async function simulateBatchCharge(users: string[]): Promise<{
  results: string[];
  amounts: bigint[];
}> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const usersVec = xdr.ScVal.scvVec(users.map((u) => addressVal(u)));
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_batch_charge_estimate", usersVec))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if ("error" in result) throw new Error(result.error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return { results: users.map(() => "Unknown"), amounts: [] };

  const variants = decodeEnumVec(retval);

  // Fetch amounts for users that would be charged (for volume estimation).
  // The variants array is index-aligned with the users array.
  const amounts: bigint[] = [];
  for (let i = 0; i < Math.min(variants.length, users.length); i++) {
    if (variants[i] === "Charged") {
      const amt = await getSubscriptionAmount(users[i]);
      amounts.push(amt ?? 0n);
    }
  }

  return { results: variants, amounts };
}

// ── Live Batch Charge ────────────────────────────────────────────────────────

interface LivePageResult {
  charged: number;
  totalVolume: bigint;
  skipCounts: Record<string, number>;
  candidates: CandidateRecord[];
  txHash?: string;
  errors: string[];
}

/**
 * Build, sign, and submit a real batch_charge transaction.
 * Returns the preview results from simulation (before submission).
 * The variants array returned by decodeEnumVec is index-aligned with the users
 * array passed to batch_charge — the contract guarantees one result per input.
 */
async function submitBatchCharge(users: string[]): Promise<{
  results: string[];
  amounts: bigint[];
  txHash: string;
}> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);

  const usersVec = xdr.ScVal.scvVec(users.map((u) => addressVal(u)));
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("batch_charge", usersVec))
    .setTimeout(30)
    .build();

  // Simulate to get fee estimation and preview results
  const simResult = await server.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);

  const retval = (simResult as { result?: { retval?: xdr.ScVal } }).result
    ?.retval;
  const previewResults = retval
    ? decodeEnumVec(retval)
    : users.map(() => "Unknown");

  // Pre-fetch amounts for charging users (preview).
  // previewResults is index-aligned with users.
  const amounts: bigint[] = [];
  for (let i = 0; i < Math.min(previewResults.length, users.length); i++) {
    if (previewResults[i] === "Charged") {
      const amt = await getSubscriptionAmount(users[i]);
      amounts.push(amt ?? 0n);
    }
  }

  // Assemble transaction with simulation results
  const prepared = assembleTransaction(tx, simResult) as any;

  // Sign with keeper secret
  const keypair = Keypair.fromSecret(KEEPER_SECRET);
  prepared.sign(keypair);

  // Submit
  const sendResult = await server.sendTransaction(prepared);
  if (sendResult.status === "ERROR") {
    const errObj = sendResult.errorResult as unknown as {
      code?: { toString(): string };
    };
    const code = errObj?.code?.toString() ?? "unknown";
    throw new Error(`Transaction failed (${code})`);
  }

  const txHash = sendResult.hash;

  // Wait for confirmation
  const TIMEOUT_MS = 60_000;
  const POLL_MS = 1_000;
  const deadline = Date.now() + TIMEOUT_MS;

  while (Date.now() < deadline) {
    const txResult = await server.getTransaction(txHash);
    if (txResult.status === "SUCCESS") break;
    if (txResult.status === "FAILED") {
      throw new Error(`Transaction ${txHash} failed on chain`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  return { results: previewResults, amounts, txHash };
}

// ── Page Processing ──────────────────────────────────────────────────────────

export async function processPageDryRun(
  users: string[],
  pageOffset: number,
  mode: "legacy" | "by_id" = "legacy",
): Promise<DryRunPageResult> {
  const result: DryRunPageResult = {
    checked: users.length,
    wouldCharge: 0,
    totalVolume: 0n,
    skipCounts: {},
    candidates: [],
    errors: [],
  };

  if (users.length === 0) return result;

  const startMs = Date.now();
  try {
    const { results, amounts } = await simulateBatchCharge(users);

    // results is index-aligned with users (same order, one entry per input).
    const tally = tallyChargeResults(users, results, amounts);
    result.wouldCharge = tally.charged;
    result.totalVolume = tally.totalVolume;
    result.skipCounts = tally.skipCounts;
    result.candidates = tally.candidates;

    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "success",
      charged: result.wouldCharge,
      skipped: users.length - result.wouldCharge,
      durationMs,
    });
    recordChargeResults({ Charged: result.wouldCharge, ...result.skipCounts });
    recordSubscriptionChargeResults(mode, {
      Charged: result.wouldCharge,
      ...result.skipCounts,
    });
  } catch (err) {
    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "failed",
      charged: 0,
      skipped: 0,
      durationMs,
      rpcError: true,
    });
    recordSubscriptionChargeResults(mode, { Failed: 1 });
    const errorStr = err instanceof Error ? err.message : String(err);
    result.errors.push(`Page ${pageOffset}: ${errorStr}`);
  }

  return result;
}

export async function processPageLive(
  users: string[],
  pageOffset: number,
  mode: "legacy" | "by_id" = "legacy",
): Promise<LivePageResult> {
  const result: LivePageResult = {
    charged: 0,
    totalVolume: 0n,
    skipCounts: {},
    candidates: [],
    errors: [],
  };

  if (users.length === 0) return result;

  const startMs = Date.now();

  try {
    const { results, amounts, txHash } = await submitBatchCharge(users);
    result.txHash = txHash;

    // results is index-aligned with users.
    const tally = tallyChargeResults(users, results, amounts);
    result.charged = tally.charged;
    result.totalVolume = tally.totalVolume;
    result.skipCounts = tally.skipCounts;
    result.candidates = tally.candidates;

    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "success",
      charged: result.charged,
      skipped: users.length - result.charged,
      durationMs,
    });
    recordChargeResults({ Charged: result.charged, ...result.skipCounts });
    recordSubscriptionChargeResults(mode, {
      Charged: result.charged,
      ...result.skipCounts,
    });

  } catch (err) {
    const durationMs = Date.now() - startMs;
    recordBatchCharge({
      status: "failed",
      charged: 0,
      skipped: 0,
      durationMs,
      rpcError: true,
    });
    recordSubscriptionChargeResults(mode, { Failed: 1 });

    const errorStr = err instanceof Error ? err.message : String(err);
    result.errors.push(`Page ${pageOffset}: ${errorStr}`);
    let ledgerSeq: number | undefined;
    try {
      const { latestLedger } = await server.getFeeStats();
      ledgerSeq = latestLedger;
    } catch {
      // ignore
    }
    writeDlqEntry({
      timestamp: new Date().toISOString(),
      offset: pageOffset,
      limit: users.length,
      users,
      error: errorStr,
      tx_xdr: null,
      attempts: 0,
      ledger: ledgerSeq,
    });
  }

  return result;
}

export interface ByIdChargeOutcome {
  result: "Charged" | "Failed";
  amount: bigint;
  txHash?: string;
  error?: string;
}

async function submitByIdCharge(
  subscription: AdditionalSubscription,
  dryRun: boolean,
): Promise<string | undefined> {
  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(KEEPER_PUBLIC_KEY);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "charge_subscription",
        addressVal(subscription.user),
        nativeToScVal(subscription.id, { type: "u64" }),
      ),
    )
    .setTimeout(30)
    .build();

  const simResult = await server.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);
  if (dryRun) return undefined;

  const prepared = assembleTransaction(tx, simResult) as any;
  prepared.sign(Keypair.fromSecret(KEEPER_SECRET));
  const sendResult = await server.sendTransaction(prepared);
  if (sendResult.status === "ERROR") {
    const errObj = sendResult.errorResult as unknown as {
      code?: { toString(): string };
    };
    const code = errObj?.code?.toString() ?? "unknown";
    throw new Error(`Transaction failed (${code})`);
  }

  const txHash = sendResult.hash;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const txResult = await server.getTransaction(txHash);
    if (txResult.status === "SUCCESS") return txHash;
    if (txResult.status === "FAILED") {
      throw new Error(`Transaction ${txHash} failed on chain`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Transaction ${txHash} was not confirmed before timeout`);
}

/** Simulate or submit one due by-ID subscription and record mode-specific metrics. */
export async function processByIdCharge(
  subscription: AdditionalSubscription,
  dryRun: boolean,
): Promise<ByIdChargeOutcome> {
  const startMs = Date.now();
  try {
    const txHash = await submitByIdCharge(subscription, dryRun);
    recordBatchCharge({
      status: "success",
      charged: 1,
      skipped: 0,
      durationMs: Date.now() - startMs,
    });
    recordChargeResults({ Charged: 1 });
    recordSubscriptionChargeResults("by_id", { Charged: 1 });
    return { result: "Charged", amount: subscription.amount, txHash };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    recordBatchCharge({
      status: "failed",
      charged: 0,
      skipped: 0,
      durationMs: Date.now() - startMs,
      rpcError: true,
      operation: "charge_subscription",
    });
    recordChargeResults({ Failed: 1 });
    recordSubscriptionChargeResults("by_id", { Failed: 1 });
    return { result: "Failed", amount: 0n, error: errorMessage };
  }
}

