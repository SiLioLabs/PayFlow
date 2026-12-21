/**
 * stellar.ts — Re-export barrel for backward compatibility during deprecation period.
 *
 * @deprecated This module is deprecated and will be removed in a future release.
 * Please import directly from the modular services:
 * - `services/rpc` for RPC configuration, Server instances, and explorer URLs
 * - `services/builders` for transaction construction functions
 * - `services/reads` for contract read, query, and simulation functions
 */

export * from "./services/rpc";
export * from "./services/builders";
export * from "./services/reads";
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>
import {
  Contract,
  Networks,
  Transaction,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  Address,
  Account,
  xdr,
} from "@stellar/stellar-sdk";
import { Server, assembleTransaction } from "@stellar/stellar-sdk/rpc";
import type {
  Subscription,
  SubscriptionTerms,
  ChargeEvent,
  SubscriptionValidationReport,
} from "./types";
import { ScValDecoder } from "./services/scval";
import { dedupedCall } from "./services/rpcCache";
import { CONTRACT_ERRORS, extractContractErrorCode, friendlyError } from "./utils/errors";
import { readCustomRpcUrl } from "./constants";

// ── Config ────────────────────────────────────────────────────────────────────

export const RPC_URL = import.meta.env.VITE_RPC_URL ?? "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE = import.meta.env.VITE_NETWORK_PASSPHRASE || Networks.TESTNET;

// Replace with your deployed contract ID after `soroban contract deploy`
export const CONTRACT_ID = import.meta.env.VITE_CONTRACT_ID ?? "";
export const TOKEN_CONTRACT_ID = import.meta.env.VITE_TOKEN_CONTRACT_ID ?? "";

// Default token address (XLM) - replace with your actual token
export const DEFAULT_TOKEN =
  import.meta.env.VITE_DEFAULT_TOKEN ?? "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";

export const server = new Server(RPC_URL);

/**
 * Returns a Server instance pointing at the active RPC URL.
 * If the user has saved a custom RPC URL in localStorage it takes precedence;
 * otherwise the build-time VITE_RPC_URL (or its fallback) is used.
 *
 * Every call creates a new Server instance so callers always get the latest URL.
 * For high-frequency work (polling hooks) the module-level `server` singleton is
 * still appropriate, but one-off transaction calls should prefer getServer().
 */
export function getServer(): Server {
  const customUrl = typeof localStorage !== "undefined" ? readCustomRpcUrl() : null;
  if (customUrl) return new Server(customUrl);
  return server;
}

// Horizon REST base URL for the active network.
// Mainnet ("Public Global Stellar Network ; September 2015") uses the public
// Horizon cluster; everything else falls back to the testnet cluster.
export function horizonBaseUrl(passphrase: string = NETWORK_PASSPHRASE): string {
  return passphrase === Networks.PUBLIC
    ? "https://horizon.stellar.org"
    : "https://horizon-testnet.stellar.org";
}

// Stellar.expert explorer base URL for the active network.
export function explorerBaseUrl(passphrase: string = NETWORK_PASSPHRASE): string {
  const network = passphrase === Networks.PUBLIC ? "public" : "testnet";
  return `https://stellar.expert/explorer/${network}`;
}

// Stellar.expert explorer link for a transaction, on the active network.
export function explorerTxUrl(hash: string, passphrase: string = NETWORK_PASSPHRASE): string {
  return `${explorerBaseUrl(passphrase)}/tx/${hash}`;
}

export interface MerchantSubscriber {
  subscriber: string;
  merchant?: string;
  amount: string;
  interval: number;
  lastCharged: number;
  nextChargeAt: number;
}

export interface ContractEvent {
  eventName: string;
  address: string;
  data: unknown;
  ledger: number;
  timestamp: string;
  txHash: string;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

/** Practical C-prefixed Stellar contract ID shape check */
export function isValidContractIdShape(id: string): boolean {
  return (
    typeof id === "string" && id.startsWith("C") && id.length === 56 && /^[A-Z0-9]+$/i.test(id)
  );
}

/** Convert a Stellar public key string to an ScVal Address */
function addressVal(addr: string): xdr.ScVal {
  return nativeToScVal(Address.fromString(addr), { type: "address" });
}

// ── Simulation preview ────────────────────────────────────────────────────────

/**
 * Result of simulating a mutation before the wallet is asked to sign.
 *
 * The RPC simulation is already performed by `buildTx`; the preview keeps the
 * resource fee and any contract error code instead of discarding them, so the
 * UI can show the effects of a transaction on confirm-modal open.
 */
export interface TxSimulationPreview {
  /** Estimated resource fee in stroops, or null when the RPC did not return one. */
  feeStroops: number | null;
  /** Same fee expressed in XLM with 7 decimals, or null when unavailable. */
  feeXlm: string | null;
  /** Canonical contract error code (e.g. "#8") surfaced by simulation. */
  errorCode: string | null;
  /** Customer-facing explanation for `errorCode`. */
  errorMessage: string | null;
  /** True only for benign codes the contract itself will reject if reached. */
  overrideAllowed: boolean;
  /** True when the wallet prompt must be suppressed until explicitly overridden. */
  blockSigning: boolean;
  /** RPC-level failure (not a contract error); signing stays allowed. */
  rpcError: string | null;
}

/**
 * Codes that are safe to override: the contract re-checks these at execution
 * time, so reaching the wallet cannot produce an unintended state change.
 * Allowance, daily-limit and fee failures are deliberately NOT overridable.
 */
const SIMULATION_SAFE_OVERRIDE_CODES = new Set(["#6", "#9", "#24"]);

const simulationPreviewCache = new Map<string, TxSimulationPreview>();
const MAX_PREVIEW_CACHE_ENTRIES = 50;

function emptyPreview(): TxSimulationPreview {
  return {
    feeStroops: null,
    feeXlm: null,
    errorCode: null,
    errorMessage: null,
    overrideAllowed: false,
    blockSigning: false,
    rpcError: null,
  };
}

function cachePreview(xdrString: string, preview: TxSimulationPreview): void {
  simulationPreviewCache.delete(xdrString);
  simulationPreviewCache.set(xdrString, preview);
  if (simulationPreviewCache.size > MAX_PREVIEW_CACHE_ENTRIES) {
    const oldest = simulationPreviewCache.keys().next().value;
    if (oldest !== undefined) simulationPreviewCache.delete(oldest);
  }
}

/** Build a preview from an RPC simulation response without throwing. */
function previewFromSimulation(simResult: unknown): TxSimulationPreview {
  const preview = emptyPreview();
  const response = simResult as {
    error?: unknown;
    minResourceFee?: unknown;
    result?: { error?: unknown };
  } | null;

  if (typeof response?.minResourceFee === "string" && response.minResourceFee) {
    const fee = Number(response.minResourceFee);
    if (Number.isFinite(fee)) {
      preview.feeStroops = fee;
      preview.feeXlm = (fee / 10_000_000).toFixed(7);
    }
  }

  const resultError = response?.result?.error;
  const rawError =
    typeof response?.error === "string" && response.error
      ? response.error
      : typeof resultError === "string" && resultError
        ? resultError
        : null;

  if (rawError) {
    const code = extractContractErrorCode(rawError);
    preview.errorCode = code;
    preview.errorMessage =
      (code && CONTRACT_ERRORS[`error(contract, ${code})`]) || friendlyError(rawError);
  }

  if (preview.errorCode) {
    preview.overrideAllowed = SIMULATION_SAFE_OVERRIDE_CODES.has(preview.errorCode);
    preview.blockSigning = true;
  }

  return preview;
}

/**
 * Simulate an already-built XDR and return fee/error metadata for display
 * before signing. Uses the preview captured while building when available, so
 * the common path costs no extra RPC round-trip.
 */
export async function simulateTransactionPreview(xdr: string): Promise<TxSimulationPreview> {
  const cached = simulationPreviewCache.get(xdr);
  if (cached) return cached;

  try {
    const tx = new Transaction(xdr, NETWORK_PASSPHRASE);
    const simResult = await getServer().simulateTransaction(tx);
    const preview = previewFromSimulation(simResult);
    cachePreview(xdr, preview);
    return preview;
  } catch (e) {
    const preview = emptyPreview();
    preview.rpcError = e instanceof Error ? e.message : String(e);
    return preview;
  }
}

/** Build, simulate, and return a ready-to-sign XDR transaction */
async function buildTx(
  sourcePublicKey: string,
  method: string,
  args: xdr.ScVal[]
): Promise<string> {
  if (!CONTRACT_ID) {
    throw new Error("VITE_CONTRACT_ID environment variable is not set");
  }

  if (!isValidContractIdShape(CONTRACT_ID)) {
    throw new Error("VITE_CONTRACT_ID is not a valid Soroban contract address");
  }

  if (typeof window !== "undefined" && window.freighter) {
    try {
      const { networkPassphrase } = await window.freighter.getNetwork();
      if (networkPassphrase !== NETWORK_PASSPHRASE) {
        throw new Error(
          "Wallet network passphrase mismatch with configured VITE_NETWORK_PASSPHRASE"
        );
      }
    } catch {
      // Older Freighter or getNetwork failure
    }
  }

  const s = getServer();
  const account = await s.getAccount(sourcePublicKey);
  const contract = new Contract(CONTRACT_ID);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const simResult = await s.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);

  const assembled = assembleTransaction(tx, simResult) as unknown as { toXDR(): string };
  const builtXdr = assembled.toXDR();
  cachePreview(builtXdr, previewFromSimulation(simResult));
  return builtXdr;
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function buildSubscribeTx(
  user: string,
  merchant: string,
  amount: bigint,
  intervalSec: bigint,
  tokenAddr: string,
  referrer: string | null,
  label: string,
  trialPeriodSec: bigint | null = null
): Promise<string> {
  const referrerVal = referrer ? { tag: "Some", val: addressVal(referrer) } : { tag: "None" };
  const trialVal =
    trialPeriodSec === null
      ? { tag: "None" }
      : { tag: "Some", val: nativeToScVal(trialPeriodSec, { type: "u64" }) };
  return buildTx(user, "subscribe_with_metadata", [
    addressVal(user),
    addressVal(merchant),
    nativeToScVal(amount, { type: "i128" }),
    nativeToScVal(intervalSec, { type: "u64" }),
    addressVal(tokenAddr),
    nativeToScVal(trialVal, { type: "option" }),
    nativeToScVal(referrerVal, { type: "option" }),
    nativeToScVal(label, { type: "string" }),
  ]);
}

export async function buildSubscribeWithEndConditionsTx(
  user: string,
  merchant: string,
  amount: bigint,
  intervalSec: bigint,
  tokenAddr: string,
  trialPeriodSec: bigint | null,
  referrer: string | null,
  maxCycles: number | null,
  endAt: bigint | null
): Promise<string> {
  const referrerVal = referrer ? { tag: "Some", val: addressVal(referrer) } : { tag: "None" };
  const trialVal =
    trialPeriodSec === null
      ? { tag: "None" }
      : { tag: "Some", val: nativeToScVal(trialPeriodSec, { type: "u64" }) };
  const maxCyclesVal =
    maxCycles === null
      ? { tag: "None" }
      : { tag: "Some", val: nativeToScVal(BigInt(maxCycles), { type: "u32" }) };
  const endAtVal =
    endAt === null
      ? { tag: "None" }
      : { tag: "Some", val: nativeToScVal(endAt, { type: "u64" }) };
  return buildTx(user, "subscribe_with_end_conditions", [
    addressVal(user),
    addressVal(merchant),
    nativeToScVal(amount, { type: "i128" }),
    nativeToScVal(intervalSec, { type: "u64" }),
    addressVal(tokenAddr),
    nativeToScVal(trialVal, { type: "option" }),
    nativeToScVal(referrerVal, { type: "option" }),
    nativeToScVal(maxCyclesVal, { type: "option" }),
    nativeToScVal(endAtVal, { type: "option" }),
  ]);
}

export async function buildSubscribeAdditionalTx(
  user: string,
  merchant: string,
  amount: bigint,
  intervalSec: bigint,
  tokenAddr: string,
  trialPeriodSec: bigint | null
): Promise<string> {
  const trialVal =
    trialPeriodSec === null
      ? { tag: "None" }
      : { tag: "Some", val: nativeToScVal(trialPeriodSec, { type: "u64" }) };
  return buildTx(user, "subscribe_additional", [
    addressVal(user),
    addressVal(merchant),
    nativeToScVal(amount, { type: "i128" }),
    nativeToScVal(intervalSec, { type: "u64" }),
    addressVal(tokenAddr),
    nativeToScVal(trialVal, { type: "option" }),
  ]);
}

export async function buildCancelTx(user: string): Promise<string> {
  return buildTx(user, "cancel", [addressVal(user)]);
}

export async function buildCancelSubscriptionTx(user: string, id: number): Promise<string> {
  return buildTx(user, "cancel_subscription", [
    addressVal(user),
    nativeToScVal(BigInt(id), { type: "u64" }),
  ]);
}

/**
 * Builds a merchant-funded prorated refund. The transaction is sourced from the
 * merchant wallet; the contract also requires the subscriber's authorization.
 */
export async function buildCancelAndRefundTx(merchant: string, user: string): Promise<string> {
  return buildTx(merchant, "cancel_and_refund_prorated", [addressVal(user), addressVal(merchant)]);
}

export async function buildPayPerUseTx(user: string, amount: bigint): Promise<string> {
  return buildTx(user, "pay_per_use", [addressVal(user), nativeToScVal(amount, { type: "i128" })]);
}

export async function buildWithdrawReferralRewardsTx(user: string, token: string): Promise<string> {
  return buildTx(user, "withdraw_referral_rewards", [addressVal(user), addressVal(token)]);
export async function buildPayPerUseSubscriptionTx(
  user: string,
  id: number,
  amount: bigint
): Promise<string> {
  return buildTx(user, "pay_per_use_subscription", [
    addressVal(user),
    nativeToScVal(BigInt(id), { type: "u64" }),
    nativeToScVal(amount, { type: "i128" }),
  ]);
}

/**
 * Builds a `pay_per_use_to` transaction that routes a one-shot payment to an
 * alternate `recipient` instead of the subscription's merchant. The contract
 * re-validates the merchant whitelist for the explicit recipient (panics with
 * `MerchantNotWhitelisted` when the whitelist is enabled and the recipient is
 * not listed), so callers should surface that error clearly on failure.
 */
export async function buildPayPerUseToTx(
  user: string,
  amount: bigint,
  recipient: string
): Promise<string> {
  return buildTx(user, "pay_per_use_to", [
    addressVal(user),
    nativeToScVal(amount, { type: "i128" }),
    addressVal(recipient),
  ]);
}

export async function buildPauseTx(user: string): Promise<string> {
  return buildTx(user, "pause", [addressVal(user)]);
}

/**
 * Builds a `pause_until` transaction that pauses the subscription up to a
 * specific Unix timestamp (seconds). The contract rejects (InvalidPauseExpiry)
 * any `expiry` that is not strictly in the future, so callers should validate
 * client-side before building the transaction to avoid a wasted round trip.
 */
export async function buildPauseUntilTx(user: string, expiry: bigint): Promise<string> {
  return buildTx(user, "pause_until", [addressVal(user), nativeToScVal(expiry, { type: "u64" })]);
}

export async function buildResumeTx(user: string): Promise<string> {
  return buildTx(user, "resume", [addressVal(user)]);
}

export async function buildTransferSubscriptionTx(user: string, newUser: string): Promise<string> {
  return buildTx(user, "transfer_subscription", [addressVal(user), addressVal(newUser)]);
}

export async function buildSetDailyLimitTx(user: string, amount: bigint): Promise<string> {
  return buildTx(user, "set_daily_limit", [
    addressVal(user),
    nativeToScVal(amount, { type: "i128" }),
  ]);
}

export type BatchChargeOutcome =
  | "Charged"
  | "Skipped"
  | "NoSubscription"
  | "Inactive"
  | "Paused"
  | "GracePeriodElapsed"
  | "Failed";

export async function buildBatchChargeTx(merchantWallet: string, users: string[]): Promise<string> {
  return buildTx(merchantWallet, "batch_charge", [
    // batch_charge(users: Vec<Address>)
    users.map((u) => addressVal(u)),
  ] as unknown as xdr.ScVal[]);
}

export async function simulateBatchCharge(
  merchantWallet: string,
  users: string[]
): Promise<BatchChargeOutcome[]> {
  if (users.length === 0) return [];

  const s = getServer();
  const account = await s.getAccount(merchantWallet);
  const contract = new Contract(CONTRACT_ID);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      // call batch_charge(users: Vec<Address>)
      contract.call("batch_charge", [users.map((u) => addressVal(u))] as unknown as xdr.ScVal[])
    )
    .setTimeout(30)
    .build();

  const simResult = await s.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);

  // Best-effort decode of return Vec<ChargeResult>
  try {
    const simResponse = simResult as {
      result?: { retval?: xdr.ScVal } | Array<{ retval?: xdr.ScVal }>;
    };
    const resultField = simResponse.result;
    const retval = Array.isArray(resultField)
      ? resultField[0]?.retval
      : resultField?.retval;
    if (!retval) return [];

    // ScVal Vec access patterns differ across SDK versions; do best-effort.
    const vecItems = retval.vec();

    if (!Array.isArray(vecItems)) return [];

    return vecItems.map((item: xdr.ScVal) => {
      const variantName = item.switch().name;
      if (
        variantName === "Charged" ||
        variantName === "Skipped" ||
        variantName === "NoSubscription" ||
        variantName === "Inactive" ||
        variantName === "Paused" ||
        variantName === "GracePeriodElapsed"
      ) {
        return variantName;
      }
      return "Failed";
    });
  } catch {
    return [];
  }
}

/**
 * Returns the trial end timestamp (Unix seconds) for a user's subscription,
 * or null if no trial is active (contract returns None).
 *
 * The contract encodes the trial end directly in `last_charged` — it returns
 * `Some(last_charged)` when `last_charged > now`, and `None` once the trial
 * has expired.
 */
export function getTrialEnd(user: string): Promise<bigint | null> {
  return dedupedCall(`getTrialEnd:${user}`, async () => {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_trial_end", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) throw new Error((result as { error: string }).error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval) return null;

    return ScValDecoder.decodeOption(retval, ScValDecoder.decodeU64);
  });
}

export function getDailyLimit(user: string): Promise<bigint | null> {
  return dedupedCall(`getDailyLimit:${user}`, async () => {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_daily_limit", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) throw new Error((result as { error: string }).error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval) return null;

    return ScValDecoder.decodeOption(retval, ScValDecoder.decodeI128);
  });
}

export function getDailySpent(user: string): Promise<bigint> {
  return dedupedCall(`getDailySpent:${user}`, async () => {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_daily_spent", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) throw new Error((result as { error: string }).error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval) return 0n;

    try {
      return ScValDecoder.decodeI128(retval);
    } catch {
      return 0n;
    }
  });
}

export function getDayStart(user: string): Promise<bigint | null> {
  return dedupedCall(`getDayStart:${user}`, async () => {
    const contract = new Contract(CONTRACT_ID);
    const account = await server.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_day_start", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await server.simulateTransaction(tx);
    if ("error" in result) throw new Error((result as { error: string }).error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval || retval.switch().name === "scvVoid") return null;

    // Contract returns Option<u64> (timestamp of window start). Some deployments may return bool.
    const type = retval.switch().name;
    if (type === "scvBool") {
      return retval.b() ? 1n : null;
    }
    try {
      const decoded = ScValDecoder.decodeOption(retval, ScValDecoder.decodeU64);
      return decoded;
    } catch {
      // Fallback: try direct u64
      try {
        return ScValDecoder.decodeU64(retval);
      } catch {
        return null;
      }
    }
  });
}

export interface DailyLimitStatus {
  limit: bigint | null;
  spent: bigint;
  remaining: bigint | null;
  dayActive: boolean;
  dayStart: bigint | null;
}

export async function getDailyLimitStatus(user: string): Promise<DailyLimitStatus> {
  const [limit, spent, dayStart] = await Promise.all([
    getDailyLimit(user),
    getDailySpent(user),
    getDayStart(user),
  ]);
  const dayActive = dayStart !== null;
  const remaining = limit !== null ? (limit > spent ? limit - spent : 0n) : null;
  return { limit, spent, remaining, dayActive, dayStart };
}

export async function buildApproveTx(
  user: string,
  tokenId: string,
  spender: string,
  amount: bigint
): Promise<string> {
  const tokenContract = new Contract(tokenId);
  const s = getServer();
  const account = await s.getAccount(user);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      tokenContract.call(
        "approve",
        addressVal(user),
        addressVal(spender),
        nativeToScVal(amount, { type: "i128" }),
        nativeToScVal(999999999n, { type: "u64" })
      )
    )
    .setTimeout(30)
    .build();

  const simResult = await s.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);

  const assembled = assembleTransaction(tx, simResult) as unknown as { toXDR(): string };
  return assembled.toXDR();
}

export function getSubscription(user: string): Promise<Subscription | null> {
  return dedupedCall(`getSubscription:${user}`, async () => {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_subscription", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) throw new Error((result as { error: string }).error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval || retval.switch().name === "scvVoid") return null;

    const subscriptionData = ScValDecoder.decodeStruct(retval, {
      merchant: ScValDecoder.decodeAddress,
      amount: (v) => ScValDecoder.decodeI128(v).toString(),
      interval: (v) => Number(ScValDecoder.decodeU64(v)),
      last_charged: (v) => Number(ScValDecoder.decodeU64(v)),
      active: ScValDecoder.decodeBool,
      paused: ScValDecoder.decodeBool,
      token: ScValDecoder.decodeAddress,
      referrer: (v) => ScValDecoder.decodeOption(v, ScValDecoder.decodeAddress),
      label: ScValDecoder.decodeSymbol,
      trial_duration: (v) => Number(ScValDecoder.decodeU64(v)),
    });

    const [label, terms] = await Promise.all([
      getSubscriptionMetadata(user),
      getSubscriptionTerms(user),
    ]);

    return {
      merchant: subscriptionData.merchant,
      amount: subscriptionData.amount,
      interval: subscriptionData.interval,
      last_charged: subscriptionData.last_charged,
      active: subscriptionData.active,
      paused: subscriptionData.paused,
      trial_duration: subscriptionData.trial_duration,
      label: label || undefined,
      terms,
    };
  });
}

export async function getSubscriptionTerms(user: string): Promise<SubscriptionTerms | null> {
  const s = getServer();
  const contract = new Contract(CONTRACT_ID);
  const account = await s.getAccount(user);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("get_subscription_terms", addressVal(user)))
    .setTimeout(30)
    .build();
  const result = await s.simulateTransaction(tx);
  if ("error" in result) throw new Error((result as { error: string }).error);
  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval || retval.switch().name === "scvVoid") return null;
  const terms = ScValDecoder.decodeStruct(retval, {
    max_cycles: (v) =>
      ScValDecoder.decodeOption(v, (item) => Number(ScValDecoder.decodeU32(item))),
    end_at: (v) =>
      ScValDecoder.decodeOption(v, (item) => Number(ScValDecoder.decodeU64(item))),
    charges_made: (v) => Number(ScValDecoder.decodeU32(v)),
  });
  return terms;
}

export async function getSubscriptionIds(
  user: string,
  from = 0,
  limit = 50
): Promise<number[]> {
  const s = getServer();
  const contract = new Contract(CONTRACT_ID);
  const account = await s.getAccount(user);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_subscription_ids",
        addressVal(user),
        nativeToScVal(BigInt(from), { type: "u64" }),
        nativeToScVal(limit, { type: "u32" })
      )
    )
    .setTimeout(30)
    .build();
  const result = await s.simulateTransaction(tx);
  if ("error" in result) throw new Error((result as { error: string }).error);
  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) return [];
  return ScValDecoder.decodeVec(retval, (v) => Number(ScValDecoder.decodeU64(v)));
}

export async function getSubscriptionById(
  user: string,
  id: number
): Promise<Subscription | null> {
  const s = getServer();
  const contract = new Contract(CONTRACT_ID);
  const account = await s.getAccount(user);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_subscription_by_id",
        addressVal(user),
        nativeToScVal(BigInt(id), { type: "u64" })
      )
    )
    .setTimeout(30)
    .build();
  const result = await s.simulateTransaction(tx);
  if ("error" in result) throw new Error((result as { error: string }).error);
  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval || retval.switch().name === "scvVoid") return null;
  const data = ScValDecoder.decodeStruct(retval, {
    merchant: ScValDecoder.decodeAddress,
    amount: (v) => ScValDecoder.decodeI128(v).toString(),
    interval: (v) => Number(ScValDecoder.decodeU64(v)),
    last_charged: (v) => Number(ScValDecoder.decodeU64(v)),
    active: ScValDecoder.decodeBool,
    paused: ScValDecoder.decodeBool,
    token: ScValDecoder.decodeAddress,
    referrer: (v) => ScValDecoder.decodeOption(v, ScValDecoder.decodeAddress),
    label: ScValDecoder.decodeSymbol,
    trial_duration: (v) => Number(ScValDecoder.decodeU64(v)),
  });
  return {
    id,
    merchant: data.merchant,
    amount: data.amount,
    interval: data.interval,
    last_charged: data.last_charged,
    active: data.active,
    paused: data.paused,
    trial_duration: data.trial_duration,
    label: data.label || undefined,
  };
}

export async function getSubscriptionMetadata(user: string): Promise<string | null> {
  try {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_metadata", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) return null;

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval) return null;

    return ScValDecoder.decodeOption(retval, ScValDecoder.decodeString);
  } catch {
    return null;
  }
}

/** Mirrors contract `SubscriptionHealth` from `get_subscription_health`. */
export interface SubscriptionHealth {
  active: boolean;
  charge_due: boolean;
  within_grace: boolean;
  has_sufficient_allowance: boolean;
  is_paused: boolean;
  trial_active: boolean;
  daily_limit_set: boolean;
}

export const CHARGE_SIM_RESULTS = [
  "WouldSucceed",
  "NotDue",
  "Inactive",
  "InsufficientAllowance",
  "GracePeriodElapsed",
  "ContractPaused",
  "SubscriptionPaused",
] as const;

export type ChargeSimResult = (typeof CHARGE_SIM_RESULTS)[number];

export const CHARGE_SIM_LABELS: Record<ChargeSimResult, string> = {
  WouldSucceed: "Next charge would succeed",
  NotDue: "Next charge is not due yet",
  Inactive: "No active subscription to charge",
  InsufficientAllowance: "Allowance is too low for the next charge",
  GracePeriodElapsed: "Grace period has elapsed — recurring charge would fail",
  ContractPaused: "Protocol is paused",
  SubscriptionPaused: "Subscription is paused — charge would fail",
};

export function normalizeSubscriptionHealth(
  raw: Partial<SubscriptionHealth> | null | undefined
): SubscriptionHealth | null {
  if (!raw) return null;
  return {
    active: !!raw.active,
    charge_due: !!raw.charge_due,
    within_grace: !!raw.within_grace,
    has_sufficient_allowance: !!raw.has_sufficient_allowance,
    is_paused: !!raw.is_paused,
    trial_active: !!raw.trial_active,
    daily_limit_set: !!raw.daily_limit_set,
  };
}

export function isSubscriptionHealthy(health: SubscriptionHealth): boolean {
  return health.active && health.has_sufficient_allowance && !health.is_paused;
}

export function subscriptionHasWarnings(health: SubscriptionHealth): boolean {
  return !isSubscriptionHealthy(health) || health.within_grace || health.charge_due;
}

/** States that would make pay-per-use fail on-chain. */
export function subscriptionHealthBlocksPay(health: SubscriptionHealth | null): boolean {
  if (!health) return false;
  return !health.active || health.is_paused;
}

export function chargeSimIsRisky(result: ChargeSimResult | null): boolean {
  return (
    result === "InsufficientAllowance" ||
    result === "GracePeriodElapsed" ||
    result === "ContractPaused" ||
    result === "SubscriptionPaused" ||
    result === "Inactive"
  );
}

export function chargeSimBlocksPay(result: ChargeSimResult | null): boolean {
  return result === "ContractPaused" || result === "SubscriptionPaused" || result === "Inactive";
}

export function payBlockedReason(
  health: SubscriptionHealth | null,
  sim: ChargeSimResult | null
): string | null {
  if (health?.is_paused || sim === "SubscriptionPaused") {
    return "Pay-per-use is unavailable while the subscription is paused. Resume first.";
  }
  if ((health && !health.active) || sim === "Inactive") {
    return "Pay-per-use requires an active subscription.";
  }
  if (sim === "ContractPaused") {
    return "Pay-per-use is unavailable while the protocol is paused.";
  }
  return null;
}

export function payWarningReason(
  health: SubscriptionHealth | null,
  sim: ChargeSimResult | null
): string | null {
  if (payBlockedReason(health, sim)) return null;
  if ((health && !health.has_sufficient_allowance) || sim === "InsufficientAllowance") {
    return "Token allowance is insufficient. Increase allowance before paying or the charge may fail.";
  }
  if (health?.within_grace) {
    return "Subscription is in its grace period. Recurring charge is overdue.";
  }
  if (sim === "GracePeriodElapsed") {
    return "Grace period has elapsed. Recurring charge would fail until the subscription is repaired.";
  }
  if (health?.charge_due) {
    return "A recurring charge is currently due.";
  }
  return null;
}

/** Decode a unit `ChargeSimResult` enum (symbol or vec-wrapped symbol). */
export function decodeChargeSimResult(
  retval: xdr.ScVal | null | undefined
): ChargeSimResult | null {
  if (!retval) return null;
  try {
    const type = retval.switch().name;
    let name: string | null = null;
    if (type === "scvSymbol") {
      name = retval.sym().toString();
    } else if (type === "scvVec") {
      const vec = retval.vec() ?? [];
      if (vec.length > 0 && vec[0].switch().name === "scvSymbol") {
        name = vec[0].sym().toString();
      }
    }
    if (name && (CHARGE_SIM_RESULTS as readonly string[]).includes(name)) {
      return name as ChargeSimResult;
    }
    return null;
  } catch {
    return null;
  }
}

export function getSubscriptionHealth(user: string): Promise<SubscriptionHealth | null> {
  return dedupedCall(`getSubscriptionHealth:${user}`, async () => {
    try {
      const s = getServer();
      const contract = new Contract(CONTRACT_ID);
      const account = await s.getAccount(user);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("get_subscription_health", addressVal(user)))
        .setTimeout(30)
        .build();

      const result = await s.simulateTransaction(tx);
      if ("error" in result) throw new Error((result as { error: string }).error);

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval || retval.switch().name === "scvVoid") return null;

      return normalizeSubscriptionHealth(
        ScValDecoder.decodeStruct(retval, {
          active: ScValDecoder.decodeBool,
          charge_due: ScValDecoder.decodeBool,
          within_grace: ScValDecoder.decodeBool,
          has_sufficient_allowance: ScValDecoder.decodeBool,
          is_paused: ScValDecoder.decodeBool,
          trial_active: ScValDecoder.decodeBool,
          daily_limit_set: ScValDecoder.decodeBool,
        })
      );
    } catch {
      return null;
    }
  });
}

/** Dry-run of on-chain `simulate_charge` — no storage writes or transfers. */
export function simulateCharge(user: string): Promise<ChargeSimResult | null> {
  return dedupedCall(`simulateCharge:${user}`, async () => {
    try {
      const contract = new Contract(CONTRACT_ID);
      const account = await server.getAccount(user);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("simulate_charge", addressVal(user)))
        .setTimeout(30)
        .build();

      const result = await server.simulateTransaction(tx);
      if ("error" in result) throw new Error((result as { error: string }).error);

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      return decodeChargeSimResult(retval);
    } catch {
      return null;
    }
  });
}

interface EventValueRecord {
  _value?: Record<string, unknown>;
  [key: string]: unknown;
}

function parseEventValueField(value: unknown, field: string): string {
  if (!value) return "";
  const record = value as EventValueRecord;
  const base = record._value?.[field] ?? record[field];
  if (base == null) return "";
  if (typeof base === "string") return base;
  if (typeof base === "number" || typeof base === "bigint") return base.toString();
  if (typeof base === "object" && "toString" in base && typeof base.toString === "function") {
    return base.toString();
  }
  return "";
}

function parseEventTime(event: { ledgerCloseTime?: unknown; timestamp?: unknown }): number {
  if (typeof event.ledgerCloseTime === "number") return event.ledgerCloseTime;
  if (typeof event.ledgerCloseTime === "string") return Number(event.ledgerCloseTime) || 0;
  if (typeof event.timestamp === "string") return Math.floor(Date.parse(event.timestamp) / 1000);
  return 0;
}

export async function getMerchantSubscribers(merchant: string): Promise<MerchantSubscriber[]> {
  try {
    const response = await server.getEvents({
      startLedger: undefined,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: 1000,
    });

    const latestSubscribeByUser = new Map<
      string,
      {
        merchant: string;
        amount: string;
        interval: number;
        timestamp: number;
      }
    >();
    const latestCancelByUser = new Map<string, number>();
    const latestChargeByUserAndMerchant = new Map<string, number>();

    for (const event of response.events) {
      if (!event.topic || event.topic.length < 2) continue;
      const eventType = event.topic[0]?.toString();
      const userAddress = event.topic[1]?.toString();
      if (!userAddress) continue;

      const eventTime = parseEventTime(event);
      switch (eventType) {
        case "subscribed": {
          const subscribedMerchant = parseEventValueField(event.value, "merchant");
          const amount = parseEventValueField(event.value, "amount");
          const intervalString = parseEventValueField(event.value, "interval");
          const interval = Number(intervalString) || 0;
          const existing = latestSubscribeByUser.get(userAddress);
          if (!existing || eventTime > existing.timestamp) {
            latestSubscribeByUser.set(userAddress, {
              merchant: subscribedMerchant,
              amount,
              interval,
              timestamp: eventTime,
            });
          }
          break;
        }
        case "cancelled": {
          const existingCancel = latestCancelByUser.get(userAddress) || 0;
          if (eventTime > existingCancel) {
            latestCancelByUser.set(userAddress, eventTime);
          }
          break;
        }
        case "charged": {
          const chargedMerchant = parseEventValueField(event.value, "merchant");
          const key = `${userAddress}:${chargedMerchant}`;
          const existingCharge = latestChargeByUserAndMerchant.get(key) || 0;
          if (eventTime > existingCharge) {
            latestChargeByUserAndMerchant.set(key, eventTime);
          }
          break;
        }
      }
    }

    const subscribers: MerchantSubscriber[] = [];

    for (const [userAddress, subscribe] of latestSubscribeByUser.entries()) {
      if (subscribe.merchant !== merchant) continue;
      const cancelAt = latestCancelByUser.get(userAddress) ?? 0;
      if (cancelAt >= subscribe.timestamp) continue;

      const chargeKey = `${userAddress}:${merchant}`;
      const lastCharged = Math.max(
        subscribe.timestamp,
        latestChargeByUserAndMerchant.get(chargeKey) ?? 0
      );
      const nextChargeAt = lastCharged + subscribe.interval;

      subscribers.push({
        subscriber: userAddress,
        merchant: subscribe.merchant,
        amount: subscribe.amount,
        interval: subscribe.interval,
        lastCharged,
        nextChargeAt,
      });
    }

    return subscribers.sort((a, b) => a.subscriber.localeCompare(b.subscriber));
  } catch {
    return [];
  }
}

export async function getMerchantRevenueHistory(merchant: string, days = 7): Promise<bigint[]> {
  try {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(merchant);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call(
          "get_merchant_revenue_history",
          addressVal(merchant),
          nativeToScVal(days, { type: "u32" })
        )
      )
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) return [];

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval) return [];

    return ScValDecoder.decodeVec(retval, ScValDecoder.decodeI128);
  } catch {
    return [];
  }
}

export interface MerchantRevenueDay {
  day: number;
  amount: bigint;
}

const REVENUE_DAY_PAGE_SIZE = 30;

/** Reads one bounded page of the merchant's daily revenue buckets. */
export async function getMerchantRevenueDayPage(
  merchant: string,
  offset: number,
  limit = REVENUE_DAY_PAGE_SIZE
): Promise<MerchantRevenueDay[]> {
  const s = getServer();
  const contract = new Contract(CONTRACT_ID);
  const account = await s.getAccount(merchant);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        "get_merchant_revenue_day_page",
        addressVal(merchant),
        nativeToScVal(offset, { type: "u32" }),
        nativeToScVal(Math.min(limit, REVENUE_DAY_PAGE_SIZE), { type: "u32" })
      )
    )
    .setTimeout(30)
    .build();

  const result = await s.simulateTransaction(tx);
  if ("error" in result) throw new Error((result as { error: string }).error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval) throw new Error("Revenue history response was empty");

  return ScValDecoder.decodeVec(retval, (entry) => {
    if (entry.switch().name !== "scvVec") {
      throw new Error("Revenue history returned an invalid daily entry");
    }
    const tuple = entry.vec();
    if (!tuple || tuple.length !== 2) {
      throw new Error("Revenue history returned an invalid daily entry");
    }
    return {
      day: Number(ScValDecoder.decodeU64(tuple[0])),
      amount: ScValDecoder.decodeI128(tuple[1]),
    };
  });
}

/** Reads every daily bucket using the contract's bounded page size. */
export async function getMerchantRevenueDays(merchant: string): Promise<MerchantRevenueDay[]> {
  const days: MerchantRevenueDay[] = [];
  for (let offset = 0; ; offset += REVENUE_DAY_PAGE_SIZE) {
    const page = await getMerchantRevenueDayPage(merchant, offset);
    days.push(...page);
    if (page.length < REVENUE_DAY_PAGE_SIZE) return days;
  }
}

export function getMerchantRevenue(merchant: string): Promise<bigint> {
  return dedupedCall(`getMerchantRevenue:${merchant}`, async () => {
    try {
      const s = getServer();
      const contract = new Contract(CONTRACT_ID);
      const account = await s.getAccount(merchant);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("get_merchant_revenue", addressVal(merchant)))
        .setTimeout(30)
        .build();

      const result = await s.simulateTransaction(tx);
      if ("error" in result) return 0n;

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval) return 0n;

      try {
        return ScValDecoder.decodeI128(retval);
      } catch {
        return 0n;
      }
    } catch {
      return 0n;
    }
  });
}

/**
 * Fetch the XLM (or requested asset) balance for an account from Horizon.
 *
 * Returns "0" only when the account exists but holds no matching balance entry.
 * Network/HTTP/JSON failures throw so callers (useStellarBalance) can surface
 * the error instead of silently rendering $0.
 */
export async function getBalance(
  publicKey: string,
  fields?: { asset_type?: string }
): Promise<string> {
  // Note: Horizon /accounts/{id} endpoint does not support filtering by asset_type,
  // so we append the query parameter but still parse client-side.
  const query = fields?.asset_type ? `?asset_type=${fields.asset_type}` : "";
  const resp = await fetch(`${horizonBaseUrl()}/accounts/${publicKey}${query}`);
  if (!resp.ok) throw new Error(`Horizon API error: ${resp.status}`);
  const data = await resp.json();

  const assetType = fields?.asset_type ?? "native";
  const nativeBalance = data.balances?.find(
    (b: { asset_type: string; balance: string }) => b.asset_type === assetType
  );
  return nativeBalance?.balance ?? "0";
}

export function getTokenBalance(owner: string, tokenId: string): Promise<bigint> {
  if (!tokenId) return Promise.reject(new Error("Token ID is required."));

  return dedupedCall(`getTokenBalance:${owner}:${tokenId}`, async () => {
    try {
      const tokenContract = new Contract(tokenId);
      const account = await server.getAccount(owner);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(tokenContract.call("balance", addressVal(owner)))
        .setTimeout(30)
        .build();

      const result = await server.simulateTransaction(tx);
      if ("error" in result) return 0n;

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval) return 0n;

      try {
        return ScValDecoder.decodeI128(retval);
      } catch {
        return 0n;
      }
    } catch {
      return 0n;
    }
  });
}

export function getAllowance(owner: string, tokenId = TOKEN_CONTRACT_ID): Promise<bigint> {
  if (!tokenId) return Promise.reject(new Error("VITE_TOKEN_CONTRACT_ID is not configured."));

  return dedupedCall(`getAllowance:${owner}:${tokenId}`, async () => {
    try {
      const s = getServer();
      const tokenContract = new Contract(tokenId);
      const account = await s.getAccount(owner);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(
          tokenContract.call(
            "allowance",
            addressVal(owner),
            nativeToScVal(CONTRACT_ID, { type: "address" })
          )
        )
        .setTimeout(30)
        .build();

      const result = await s.simulateTransaction(tx);
      if ("error" in result) return 0n;

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval) return 0n;

      try {
        return ScValDecoder.decodeI128(retval);
      } catch {
        return 0n;
      }
    } catch {
      return 0n;
    }
  });
}

// ── Event Fetching ────────────────────────────────────────────────────────────

/**
 * Fetch contract events by event name, optionally filtered by address.
 * eventName matches the first topic (e.g. "subscribed", "charged", "cancelled", "pay_per_use").
 */
export function getPauseUntil(user: string): Promise<number | null> {
  return dedupedCall(`getPauseUntil:${user}`, async () => {
    const { events } = await fetchEvents("pause_until", user);
    const now = Math.floor(Date.now() / 1000);
    let latestTime = -1;
    let expiry: number | null = null;

    for (const event of events) {
      const raw = parseEventValueField(event.data, "expiry_timestamp");
      const candidate = Number(raw);
      if (!Number.isFinite(candidate) || candidate <= now) continue;
      const eventTime = Date.parse(event.timestamp);
      if (eventTime > latestTime) {
        latestTime = eventTime;
        expiry = candidate;
      }
    }

    return expiry;
  });
}

export async function fetchEvents(
  eventName: string,
  address?: string,
  cursor?: string
): Promise<{ events: ContractEvent[]; nextCursor?: string }> {
  try {
    const response = await server.getEvents({
      cursor,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: 100,
    });

    const events = response.events
      .filter((event) => {
        if (!event.topic || event.topic.length < 1) return false;
        if (event.topic[0]?.toString() !== eventName) return false;
        if (address && event.topic[1]?.toString() !== address) return false;
        return true;
      })
      .map((event) => ({
        eventName,
        address: event.topic[1]?.toString() ?? "",
        data: event.value,
        ledger: event.ledger ?? 0,
        timestamp: event.ledgerCloseTime
          ? new Date(event.ledgerCloseTime * 1000).toISOString()
          : new Date().toISOString(),
        txHash: event.txHash ?? event.id ?? "",
      }));

    return {
      events,
      nextCursor:
        response.latestLedger > 0 && response.events.length > 0
          ? response.events[response.events.length - 1].pagingToken
          : undefined,
    };
  } catch {
    return { events: [] };
  }
}

// ── Charge History ────────────────────────────────────────────────────────────

export async function getChargeHistory(user: string): Promise<ChargeEvent[]> {
  try {
    const response = await server.getEvents({
      startLedger: undefined,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: 50,
    });

    return response.events
      .filter((event) => {
        if (!event.topic || event.topic.length < 2) return false;
        const eventType = event.topic[0]?.toString();
        if (eventType !== "charged") return false;
        return event.topic[1]?.toString() === user;
      })
      .map((event) => {
        let merchant = "";
        let amount = "0";
        let timestamp = 0;

        try {
          const val = event.value as EventValueRecord | undefined;
          if (val?._value?.merchant) merchant = String(val._value.merchant);
          if (val?._value?.amount) amount = String(val._value.amount);
          if (val?._value?.charged_at) timestamp = Number(val._value.charged_at);
          if (timestamp === 0 && event.ledgerCloseTime) timestamp = event.ledgerCloseTime;
        } catch (e) {
          console.warn("Charge event parsing failed:", e);
        }

        return {
          date: new Date(timestamp * 1000),
          amount,
          txHash: event.txHash || event.id || "",
          merchant,
        };
      })
      .sort((a: ChargeEvent, b: ChargeEvent) => b.date.getTime() - a.date.getTime());
  } catch {
    return [];
  }
}

// ── Contract pause state ─────────────────────────────────────────────────────

/**
 * Returns true if the contract is currently paused, false if not.
 * Returns null if the RPC call fails — callers must treat null as "unknown"
 * and must NOT show the pause banner when the result is uncertain.
 *
 * Uses a static read-only simulation source; no wallet connection required.
 */
export async function getContractPaused(): Promise<boolean | null> {
  if (!CONTRACT_ID) return null;

  try {
    // Soroban simulates read-only calls without requiring a funded source account.
    // We supply a static source; the node ignores sequence/balance for pure
    // view-function simulations.
    const source = new Account(
      // Well-known Stellar "zero" address — safe to use as a sim-only source.
      "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
      "0"
    );

    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("is_contract_paused"))
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) return null;

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval || retval.switch().name === "scvVoid") return null;

    return retval.b?.() ?? false;
  } catch {
    return null;
  }
}

// ── Admin diagnostics ───────────────────────────────────────────────────────

export interface ContractHealthReport {
  rpcReachable: boolean;
  contractPaused: boolean;
  tokenConfigured: boolean;
  activeSubscriptions: number;
  subscriptionTtlLedgers: number | null;
  checkedAt: Date;
}

export async function getContractHealth(caller: string): Promise<ContractHealthReport> {
  const report: ContractHealthReport = {
    rpcReachable: false,
    contractPaused: false,
    tokenConfigured: false,
    activeSubscriptions: 0,
    subscriptionTtlLedgers: null,
    checkedAt: new Date(),
  };

  try {
    await getServer().getHealth();
    report.rpcReachable = true;
  } catch {
    return report;
  }

  const contract = new Contract(CONTRACT_ID);

  async function simCall(method: string, args: xdr.ScVal[] = []): Promise<xdr.ScVal | null> {
    try {
      const s = getServer();
      const account = await s.getAccount(caller);
      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();
      const result = await s.simulateTransaction(tx);
      if ("error" in result) return null;
      return (result as { result?: { retval?: xdr.ScVal } }).result?.retval ?? null;
    } catch {
      return null;
    }
  }

  // Check if contract is paused
  const pausedVal = await simCall("is_contract_paused");
  if (pausedVal && pausedVal.switch().name !== "scvVoid") {
    report.contractPaused = pausedVal.b?.() ?? false;
  }

  // Check token configured: get_active_count succeeds only when initialized
  const countVal = await simCall("get_active_count");
  if (countVal && countVal.switch().name !== "scvVoid") {
    report.tokenConfigured = true;
    try {
      report.activeSubscriptions = Number(countVal.u64());
    } catch {
      report.activeSubscriptions = 0;
    }
  }

  return report;
}

// ── Protocol stats / health check (read-only, mirrors contract types) ───────

/** Mirrors contract `ProtocolStats` from `get_protocol_stats`. */
export interface ProtocolStats {
  activeCount: bigint;
  feeBps: number;
  feeCollector: string | null;
  gracePeriod: bigint;
  whitelistEnabled: boolean;
  schemaVersion: number;
  contractPaused: boolean;
}

/** Mirrors contract `HealthReport` from `contract_health_check`. */
export interface ContractHealthCheckReport {
  isHealthy: boolean;
  contractPaused: boolean;
  tokenConfigured: boolean;
  adminConfigured: boolean;
  instanceTtlLedgers: number;
  activeSubscriptionCount: bigint;
  schemaVersion: number;
  feeCollectorSet: boolean;
  globalVolumeUtilizationPct: number;
  pendingMerchantRevCount: number;
}

const decodeU32 = (v: xdr.ScVal): number => Number(v.u32());

export interface ProtocolFee {
  collector: string;
  bps: number;
}

export function getProtocolFee(caller: string): Promise<ProtocolFee | null> {
  return dedupedCall(`getProtocolFee:${caller}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "get_fee", []);
      if (!retval || retval.switch().name === "scvVoid") return null;
      const parts = retval.vec();
      if (!parts || parts.length < 2) return null;
      return {
        collector: ScValDecoder.decodeAddress(parts[0]),
        bps: decodeU32(parts[1]),
      };
    } catch {
      return null;
    }
  });
}

/** Mirrors contract `get_fee_bounds` — the inclusive bps range for a fee commit. */
export interface FeeBounds {
  minBps: number;
  maxBps: number;
}

/**
 * Reads the protocol fee bounds from `get_fee_bounds`. The contract defaults to
 * `(0, 10000)` when governance has not configured explicit bounds.
 */
export function getFeeBounds(caller: string): Promise<FeeBounds | null> {
  return dedupedCall(`getFeeBounds:${caller}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "get_fee_bounds", []);
      if (!retval || retval.switch().name === "scvVoid") return null;
      const parts = retval.vec();
      if (!parts || parts.length < 2) return null;
      return {
        minBps: decodeU32(parts[0]),
        maxBps: decodeU32(parts[1]),
      };
    } catch {
      return null;
    }
  });
}

export function calculateProtocolFee(gross: bigint, bps: number): bigint {
  if (bps <= 0 || gross <= 0n) return 0n;
  return (gross * BigInt(bps)) / 10_000n;
}

/**
 * Mirrors `cancel_and_refund_prorated`: elapsed time saturates at the interval
 * and the unused fraction is truncated to whole stroops.
 */
export function calculateProratedRefund(
  amount: bigint,
  intervalSec: number,
  lastCharged: number,
  nowSec: number = Math.floor(Date.now() / 1000)
): bigint {
  if (amount <= 0n || intervalSec <= 0) return 0n;
  const elapsed = Math.max(0, Math.floor(nowSec) - Math.floor(lastCharged));
  const remaining = Math.max(0, intervalSec - elapsed);
  return (amount * BigInt(remaining)) / BigInt(intervalSec);
}

/** Reads aggregate protocol stats (active count, fee, grace, pause, schema version). */
export function getProtocolStats(caller: string): Promise<ProtocolStats | null> {
  return dedupedCall(`getProtocolStats:${caller}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "get_protocol_stats", []);
      if (!retval || retval.switch().name === "scvVoid") return null;

      return ScValDecoder.decodeStruct<ProtocolStats>(retval, {
        activeCount: (v) => ScValDecoder.decodeU64(v),
        feeBps: decodeU32,
        feeCollector: (v) => ScValDecoder.decodeOption(v, ScValDecoder.decodeAddress),
        gracePeriod: (v) => ScValDecoder.decodeU64(v),
        whitelistEnabled: ScValDecoder.decodeBool,
        schemaVersion: decodeU32,
        contractPaused: ScValDecoder.decodeBool,
      });
    } catch {
      return null;
    }
  });
}

/** Runs the contract's own `contract_health_check` read-only diagnostic. */
export function getContractHealthCheck(caller: string): Promise<ContractHealthCheckReport | null> {
  return dedupedCall(`getContractHealthCheck:${caller}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "contract_health_check", []);
      if (!retval || retval.switch().name === "scvVoid") return null;

      return ScValDecoder.decodeStruct<ContractHealthCheckReport>(retval, {
        isHealthy: ScValDecoder.decodeBool,
        contractPaused: ScValDecoder.decodeBool,
        tokenConfigured: ScValDecoder.decodeBool,
        adminConfigured: ScValDecoder.decodeBool,
        instanceTtlLedgers: decodeU32,
        activeSubscriptionCount: (v) => ScValDecoder.decodeU64(v),
        schemaVersion: decodeU32,
        feeCollectorSet: ScValDecoder.decodeBool,
        globalVolumeUtilizationPct: decodeU32,
        pendingMerchantRevCount: decodeU32,
      });
    } catch {
      return null;
    }
  });
}

export { getRequiredAllowance } from "./services/reads";


const VALIDATION_TIMEOUT_MS = 30_000;

function parseScString(val: xdr.ScVal): string {
  switch (val.switch().name) {
    case "scvString":
      return val.str().toString();
    case "scvSymbol":
      return val.sym().toString();
    default:
      return val.toString();
  }
}

function parseStringVec(val: xdr.ScVal | undefined): string[] {
  if (!val || val.switch().name === "scvVoid") return [];

  const items = val.vec();

  if (!Array.isArray(items)) return [];
  return items.map(parseScString).filter(Boolean);
}

function parseValidationReport(retval: xdr.ScVal): SubscriptionValidationReport {
  const report: SubscriptionValidationReport = {
    isValid: true,
    violations: [],
    missingRecords: [],
    invalidStateTransitions: [],
    corruptedReferences: [],
  };

  if (retval.switch().name === "scvVoid") {
    return report;
  }

  for (const entry of retval.map() ?? []) {
    const key = entry.key().sym().toString();
    const val = entry.val();

    switch (key) {
      case "is_valid":
        report.isValid = val.b();
        break;
      case "violations":
        report.violations = parseStringVec(val);
        break;
      case "missing_records":
        report.missingRecords = parseStringVec(val);
        break;
      case "invalid_state_transitions":
        report.invalidStateTransitions = parseStringVec(val);
        break;
      case "corrupted_references":
        report.corruptedReferences = parseStringVec(val);
        break;
    }
  }

  return report;
}

async function simulateContractRead(
  sourcePublicKey: string,
  method: string,
  args: xdr.ScVal[],
  timeoutMs = VALIDATION_TIMEOUT_MS
): Promise<xdr.ScVal | null> {
  const s = getServer();
  const account = await s.getAccount(sourcePublicKey);
  const contract = new Contract(CONTRACT_ID);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const simPromise = s.simulateTransaction(tx);
  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("Validation request timed out")), timeoutMs);
  });

  const result = await Promise.race([simPromise, timeoutPromise]);
  if ("error" in result) throw new Error(result.error);

  return (result as { result?: { retval?: xdr.ScVal } }).result?.retval ?? null;
}

/** Returns the configured contract admin address, or null if unset. */
export async function getContractAdmin(sourcePublicKey: string): Promise<string | null> {
  if (!CONTRACT_ID) throw new Error("VITE_CONTRACT_ID is not configured.");

  try {
    const retval = await simulateContractRead(sourcePublicKey, "get_admin", []);
    if (!retval || retval.switch().name === "scvVoid") return null;

    if (retval.switch().name === "scvAddress") {
      return Address.fromScVal(retval).toString();
    }

    // Option<Address>
    const inner = extractOptionAddress(retval);
    if (inner) {
      return Address.fromScVal(inner).toString();
    }

    return null;
  } catch {
    return null;
  }
}

/** Extracts the inner ScVal from an Option<Address> ScVal, if present. */
function extractOptionAddress(retval: xdr.ScVal): xdr.ScVal | null {
  if (retval.switch().name === "scvVoid") return null;
  if (retval.switch().name === "scvAddress") return retval;
  const vec = retval.vec();
  if (Array.isArray(vec) && vec.length > 0) return vec[0];
  return null;
}

/** Runs on-chain subscription integrity diagnostics for a user address. */
export async function validateSubscription(
  sourcePublicKey: string,
  userAddress: string
): Promise<SubscriptionValidationReport> {
  if (!CONTRACT_ID) throw new Error("VITE_CONTRACT_ID is not configured.");

  const retval = await simulateContractRead(sourcePublicKey, "validate_subscription", [
    addressVal(userAddress),
  ]);

  if (!retval) {
    throw new Error("Contract returned no validation result");
  }

  return parseValidationReport(retval);
}

export async function buildRepairSubscriptionTx(
  adminPublicKey: string,
  userAddress: string
): Promise<string> {
  return buildTx(adminPublicKey, "repair_subscription", [addressVal(userAddress)]);
}

function parseFixedInconsistenciesFromEventValue(value: unknown): number | null {
  if (value == null) return null;

  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);

  const raw = value as EventValueRecord;
  const direct =
    raw._value?.fixed_inconsistencies ?? raw.fixed_inconsistencies ?? raw._value ?? raw;

  if (typeof direct === "number") return direct;
  if (typeof direct === "bigint") return Number(direct);

  if (
    typeof direct === "object" &&
    direct !== null &&
    "u32" in direct &&
    typeof direct.u32 === "function"
  ) {
    return Number(direct.u32());
  }
  if (typeof direct === "object" && direct !== null && typeof direct.toString === "function") {
    const str = direct.toString();
    if (/^\d+$/.test(str)) return Number(str);
  }

  return null;
}

/** Extracts the fixed inconsistency count from a `subscription_repaired` contract event. */
export async function parseSubscriptionRepairedEvent(txHash: string): Promise<number | null> {
  try {
    const s = getServer();
    const tx = await s.getTransaction(txHash);
    if (tx.status !== "SUCCESS") return null;

    const events = (tx as { events?: Array<{ topic?: unknown[]; value?: unknown }> }).events ?? [];

    for (const event of events) {
      const topicName = event.topic?.[0]?.toString?.() ?? String(event.topic?.[0] ?? "");
      if (topicName !== "subscription_repaired") continue;

      const count = parseFixedInconsistenciesFromEventValue(event.value);
      if (count != null && !Number.isNaN(count)) {
        return count;
      }
    }

    // Fallback: scan recent contract events tied to this transaction hash.
    const response = await s.getEvents({
      startLedger: undefined,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: 50,
    });

    for (const event of response.events) {
      if (event.txHash !== txHash && event.id !== txHash) continue;
      const topicName = event.topic?.[0]?.toString?.() ?? "";
      if (topicName !== "subscription_repaired") continue;

      const count = parseFixedInconsistenciesFromEventValue(event.value);
      if (count != null && !Number.isNaN(count)) {
        return count;
      }
    }

    return null;
  } catch {
    return null;
  }
}

// ── Admin Batch Operations ────────────────────────────────────────────────────

/**
 * Builds an XDR transaction for `batch_pause_subscriptions`.
 * Admin-only. Contract limit: 25 addresses per call.
 */
export async function buildBatchPauseSubscriptionsTx(
  adminPublicKey: string,
  users: string[]
): Promise<string> {
  return buildTx(adminPublicKey, "batch_pause_subscriptions", [
    nativeToScVal(
      users.map((u) => Address.fromString(u)),
      { type: "vec" }
    ),
  ]);
}

/**
 * Builds an XDR transaction for `whitelist_batch_add`.
 * Admin-only. Contract limit: 50 addresses per call.
 */
export async function buildWhitelistBatchAddTx(
  adminPublicKey: string,
  merchants: string[]
): Promise<string> {
  return buildTx(adminPublicKey, "whitelist_batch_add", [
    nativeToScVal(
      merchants.map((m) => Address.fromString(m)),
      { type: "vec" }
    ),
  ]);
}

/**
 * Builds an XDR transaction for `whitelist_batch_remove`.
 * Admin-only. Contract limit: 50 addresses per call.
 */
export async function buildWhitelistBatchRemoveTx(
  adminPublicKey: string,
  merchants: string[]
): Promise<string> {
  return buildTx(adminPublicKey, "whitelist_batch_remove", [
    nativeToScVal(
      merchants.map((m) => Address.fromString(m)),
      { type: "vec" }
    ),
  ]);
}
// ── Two-step protocol fee ─────────────────────────────────────────────────────

/**
 * Builds an XDR transaction for the first step of a fee change.
 * Admin-only. The proposal is held in temporary storage and only takes effect
 * after `commit_fee`, provided it falls inside the current fee bounds.
 */
export async function buildProposeFeeTx(
  adminPublicKey: string,
  collector: string,
  bps: number
): Promise<string> {
  return buildTx(adminPublicKey, "propose_fee", [
    addressVal(collector),
    nativeToScVal(bps, { type: "u32" }),
  ]);
}

/** Builds an XDR transaction for `commit_fee` (second step of a fee change). Admin-only. */
export async function buildCommitFeeTx(adminPublicKey: string): Promise<string> {
  return buildTx(adminPublicKey, "commit_fee", []);
}

/** Builds an XDR transaction for `clear_fee`, removing the collector and bps. Admin-only. */
export async function buildClearFeeTx(adminPublicKey: string): Promise<string> {
  return buildTx(adminPublicKey, "clear_fee", []);
}

/**
 * Builds an XDR transaction for `set_fee_bounds`. Admin-only.
 * The contract requires `minBps <= maxBps <= 10_000`.
 */
export async function buildSetFeeBoundsTx(
  adminPublicKey: string,
  minBps: number,
  maxBps: number
): Promise<string> {
  return buildTx(adminPublicKey, "set_fee_bounds", [
    nativeToScVal(minBps, { type: "u32" }),
    nativeToScVal(maxBps, { type: "u32" }),
  ]);
}

// ── TTL / Archived-state helpers ──────────────────────────────────────────────

/**
 * Soroban RPC error codes and message patterns that indicate a contract entry
 * has been archived by the network's state-expiry mechanism.
 *
 * The canonical indicator is error code -32700 ("entryExpired") or the string
 * "archived" appearing in the RPC error message.  Both are treated identically
 * from the UI's perspective: the user must call `extend_subscription_ttl`.
 */
const ARCHIVED_ERROR_PATTERNS = [
  /entryexpired/i,
  /entry.*expired/i,
  /archived/i,
  /ttl.*expired/i,
  /state.*expir/i,
  /-32700/,
] as const;

/**
 * Returns true when an error message or object originates from a Soroban RPC
 * "entry archived / TTL expired" condition.
 */
export function isArchivedError(err: unknown): boolean {
  const msg =
    err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err ?? "");

  return ARCHIVED_ERROR_PATTERNS.some((pattern) => pattern.test(msg));
}

/**
 * Builds a transaction that calls `extend_subscription_ttl(subscriber)` on the
 * contract.  The transaction can be signed by anyone — no admin auth is needed.
 *
 * @param callerPublicKey - The Stellar public key used to build/fund the tx (can be the user themselves)
 * @param subscriberAddress - The subscriber whose persistent storage entry should be extended
 * @returns XDR-encoded transaction ready for signing
 */
export async function buildExtendSubscriptionTtlTx(
  callerPublicKey: string,
  subscriberAddress: string
): Promise<string> {
  return buildTx(callerPublicKey, "extend_subscription_ttl", [addressVal(subscriberAddress)]);
}

// Subscription label (#1622) and trial extension (#1621) builders live in the
// modular services layer; re-exported here so components keep importing from
// this barrel during the deprecation period.
export { buildSetMetadataTx, buildClearMetadataTx, buildExtendTrialTx } from "./services/builders";

/**
 * Estimates the fee (in stroops) for an `extend_subscription_ttl` call by
 * running a simulation and reading back the min-resource-fee.
 *
 * Returns `null` when the simulation cannot be completed (e.g. RPC unavailable).
 */
export async function estimateExtendTtlFee(
  callerPublicKey: string,
  subscriberAddress: string
): Promise<bigint | null> {
  try {
    const s = getServer();
    const account = await s.getAccount(callerPublicKey);
    const contract = new Contract(CONTRACT_ID);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("extend_subscription_ttl", addressVal(subscriberAddress)))
      .setTimeout(30)
      .build();

    const simResult = await s.simulateTransaction(tx);
    if ("error" in simResult) return null;

    // The minResourceFee field is returned as a string by the RPC
    const minFee = (simResult as { minResourceFee?: string }).minResourceFee;
    if (minFee) return BigInt(minFee);

    return null;
  } catch {
    return null;
  }
}

export function getSubscriptionToken(user: string): Promise<string | null> {
  return dedupedCall(`getSubscriptionToken:${user}`, async () => {
    try {
      const contract = new Contract(CONTRACT_ID);
      const account = await server.getAccount(user);
      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("get_subscription", addressVal(user)))
        .setTimeout(30)
        .build();

      const result = await server.simulateTransaction(tx);
      if ("error" in result) return null;
      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval || retval.switch().name === "scvVoid") return null;

      const decoded = ScValDecoder.decodeStruct(retval, {
        token: ScValDecoder.decodeAddress,
      });
      return decoded.token;
    } catch {
      return null;
    }
  });
}

export function getReferral(user: string): Promise<string | null> {
  return dedupedCall(`getReferral:${user}`, async () => {
    try {
      const contract = new Contract(CONTRACT_ID);
      const account = await server.getAccount(user);
      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("get_referral", addressVal(user)))
        .setTimeout(30)
        .build();

      const result = await server.simulateTransaction(tx);
      if ("error" in result) return null;
      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval || retval.switch().name === "scvVoid") return null;
      return ScValDecoder.decodeAddress(retval);
    } catch {
      return null;
    }
  });
}

export function getReferrer(user: string): Promise<string | null> {
  return dedupedCall(`getReferrer:${user}`, async () => {
    try {
      const contract = new Contract(CONTRACT_ID);
      const account = await server.getAccount(user);
      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("get_referrer", addressVal(user)))
        .setTimeout(30)
        .build();

      const result = await server.simulateTransaction(tx);
      if ("error" in result) return null;
      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval || retval.switch().name === "scvVoid") return null;
      return ScValDecoder.decodeAddress(retval);
    } catch {
      return null;
    }
  });
}

export function getReferralRewardBalance(user: string, token: string): Promise<bigint> {
  return dedupedCall(`getReferralRewardBalance:${user}:${token}`, async () => {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call("get_referral_reward_balance", addressVal(user), addressVal(token))
      )
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) throw new Error(result.error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    return retval ? ScValDecoder.decodeI128(retval) : 0n;
  });
}
/** Returns the pending admin address awaiting accept_admin(), or null if none. */
export async function getContractPendingAdmin(sourcePublicKey: string): Promise<string | null> {
  if (!CONTRACT_ID) return null;
  try {
    const retval = await simulateContractRead(sourcePublicKey, "get_pending_admin", []);
    if (!retval || retval.switch().name === "scvVoid") return null;
    if (retval.switch().name === "scvAddress") {
      return Address.fromScVal(retval).toString();
    }
    // Option<Address>
    const inner = extractOptionAddress(retval);
    if (inner) {
      return Address.fromScVal(inner).toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Builds a transfer_admin(new_admin) transaction for signing by the current admin. */
export async function buildTransferAdminTx(
  adminPublicKey: string,
  newAdmin: string
): Promise<string> {
  return buildTx(adminPublicKey, "transfer_admin", [addressVal(newAdmin)]);
}

/** Builds an accept_admin() transaction for signing by the pending admin. */
export async function buildAcceptAdminTx(pendingAdminPublicKey: string): Promise<string> {
  return buildTx(pendingAdminPublicKey, "accept_admin", []);
}

// ── Issue #4: Withdraw Merchant Revenue ───────────────────────────────────────

/**
 * Builds a transaction for a merchant to withdraw their accumulated revenue.
 * Requires merchant authorization. Fails with ZeroBalanceAvailable (21) if
 * the merchant has no withdrawable revenue.
 */
export async function buildWithdrawMerchantRevenueTx(merchantPublicKey: string): Promise<string> {
  return buildTx(merchantPublicKey, "withdraw_merchant_revenue", [addressVal(merchantPublicKey)]);
}
// ── Issue #3: Merchant Freeze with Reason ─────────────────────────────────────

/**
 * Reads the freeze reason for a merchant.
 * Returns null if the merchant is not frozen.
 */
export function getMerchantFreezeReason(
  caller: string,
  merchant: string
): Promise<string | null> {
  return dedupedCall(`getMerchantFreezeReason:${merchant}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "get_merchant_freeze_reason", [
        addressVal(merchant),
      ]);
      if (!retval || retval.switch().name === "scvVoid") return null;

      return ScValDecoder.decodeOption(retval, ScValDecoder.decodeString);
    } catch {
      return null;
    }
  });
}

// ── Issue #2: Contract Config ─────────────────────────────────────────────────

export interface ContractConfig {
  feeBps: number;
  feeCollector: string | null;
  gracePeriod: bigint;
  minInterval: bigint;
  minAmount: bigint;
  maxBatchSize: number;
  globalVolumeCap: bigint;
  whitelistEnabled: boolean;
  paused: boolean;
  schemaVersion: number;
}

/**
 * Reads the complete contract configuration in a single RPC call.
 * Returns fee, grace period, limits, whitelist state, and pause state.
 */
export function getContractConfig(caller: string): Promise<ContractConfig | null> {
  return dedupedCall(`getContractConfig:${caller}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "get_contract_config", []);
      if (!retval || retval.switch().name === "scvVoid") return null;

      return ScValDecoder.decodeStruct<ContractConfig>(retval, {
        feeBps: decodeU32,
        feeCollector: (v) => ScValDecoder.decodeOption(v, ScValDecoder.decodeAddress),
        gracePeriod: (v) => ScValDecoder.decodeU64(v),
        minInterval: (v) => ScValDecoder.decodeU64(v),
        minAmount: (v) => ScValDecoder.decodeI128(v),
        maxBatchSize: decodeU32,
        globalVolumeCap: (v) => ScValDecoder.decodeI128(v),
        whitelistEnabled: ScValDecoder.decodeBool,
        paused: ScValDecoder.decodeBool,
        schemaVersion: decodeU32,
      });
    } catch {
      return null;
    }
  });
}

// ── Issue #1: Pending Upgrade ─────────────────────────────────────────────────

export interface PendingUpgrade {
  wasmHash: string;
  expiry: number | null;
}

/**
 * Reads the pending upgrade WASM hash from contract temporary storage.
 * Returns null if no upgrade is queued or the proposal has expired.
 */
export function getPendingUpgrade(caller: string): Promise<PendingUpgrade | null> {
  return dedupedCall(`getPendingUpgrade:${caller}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "get_pending_upgrade", []);
      if (!retval || retval.switch().name === "scvVoid") return null;

      // Contract returns Option<BytesN<32>>
      const hashBytes = ScValDecoder.decodeOption(retval, (v: xdr.ScVal) => {
        if (v.switch().name === "scvBytes") {
          return Buffer.from(v.bytes()).toString("hex");
        }
        return null;
      });

      if (!hashBytes) return null;

      return {
        wasmHash: hashBytes,
        expiry: null, // TTL info not directly available from contract read
      };
    } catch {
      return null;
    }
  });
}

/**
 * Builds a transaction to freeze a merchant with an optional reason.
 * Admin-only operation. Reason must be 128 bytes or fewer.
 */
export async function buildFreezeMerchantTx(
  adminPublicKey: string,
  merchant: string,
  reason: string | null
): Promise<string> {
  // Validate reason length client-side (contract enforces 128 bytes)
  if (reason && new TextEncoder().encode(reason).length > 128) {
    throw new Error("Freeze reason must be 128 bytes or fewer (error code 47)");
  }

  const reasonVal = reason
    ? { tag: "Some", val: nativeToScVal(reason, { type: "string" }) }
    : { tag: "None" };

  return buildTx(adminPublicKey, "freeze_merchant", [
    addressVal(merchant),
    nativeToScVal(reasonVal, { type: "option" }),
  ]);
}

/**
 * Builds a transaction to unfreeze a merchant.
 * Admin-only operation.
 */
export async function buildUnfreezeMerchantTx(
  adminPublicKey: string,
  merchant: string
): Promise<string> {
  return buildTx(adminPublicKey, "unfreeze_merchant", [addressVal(merchant)]);
}

/**
 * Builds a transaction to propose a new WASM hash for upgrade.
 * Admin-only operation.
 */
export async function buildProposeUpgradeTx(
  adminPublicKey: string,
  wasmHash: string
): Promise<string> {
  // Convert hex string to BytesN<32>
  const hashBuffer = Buffer.from(wasmHash, "hex");
  if (hashBuffer.length !== 32) {
    throw new Error("WASM hash must be exactly 32 bytes (64 hex characters)");
  }

  return buildTx(adminPublicKey, "propose_upgrade", [
    nativeToScVal(hashBuffer, { type: "bytes" }),
  ]);
}

/**
 * Builds a transaction to cancel a pending upgrade proposal.
 * Admin-only operation.
 */
export async function buildCancelPendingUpgradeTx(adminPublicKey: string): Promise<string> {
  return buildTx(adminPublicKey, "cancel_pending_upgrade", []);
}

/**
 * Builds a transaction to commit a pending upgrade.
 * Admin-only operation. Requires typing the hash prefix to confirm.
 */
export async function buildCommitUpgradeTx(adminPublicKey: string): Promise<string> {
  return buildTx(adminPublicKey, "commit_upgrade", []);
}
