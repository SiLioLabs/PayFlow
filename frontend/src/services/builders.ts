/**
 * services/builders.ts — Transaction builder functions for FlowPay contract invocations
 */

import {
  Contract,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  Address,
  xdr,
} from "@stellar/stellar-sdk";
import { assembleTransaction } from "@stellar/stellar-sdk/rpc";
import {
  CONTRACT_ID,
  NETWORK_PASSPHRASE,
  getServer,
  isValidContractIdShape,
  addressVal,
} from "./rpc";

/** Build, simulate, and return a ready-to-sign XDR transaction */
export async function buildTx(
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
  return assembled.toXDR();
}

export async function buildSubscribeTx(
  user: string,
  merchant: string,
  amount: bigint,
  intervalSec: bigint,
  tokenAddr: string,
  referrer: string | null,
  label: string
): Promise<string> {
  const referrerVal = referrer ? { tag: "Some", val: addressVal(referrer) } : { tag: "None" };
  return buildTx(user, "subscribe", [
    addressVal(user),
    addressVal(merchant),
    nativeToScVal(amount, { type: "i128" }),
    nativeToScVal(intervalSec, { type: "u64" }),
    addressVal(tokenAddr),
    nativeToScVal(referrerVal, { type: "option" }),
    nativeToScVal(label, { type: "symbol" }),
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

export async function buildPayPerUseTx(user: string, amount: bigint): Promise<string> {
  return buildTx(user, "pay_per_use", [addressVal(user), nativeToScVal(amount, { type: "i128" })]);
}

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
 * Builds an idempotent `pay_per_use_with_nonce` transaction. The contract
 * records the nonce and rejects replays, so retries of the same intended
 * payment must reuse the same nonce value.
 */
export async function buildPayPerUseWithNonceTx(
  user: string,
  amount: bigint,
  nonce: bigint | string
): Promise<string> {
  return buildTx(user, "pay_per_use_with_nonce", [
    addressVal(user),
    nativeToScVal(amount, { type: "i128" }),
    nativeToScVal(nonce, { type: "u64" }),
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

/**
 * Builds an idempotent `pay_per_use_to_with_nonce` transaction that routes a
 * one-shot payment to an alternate `recipient` while carrying a replay-safe
 * nonce. Retries of the same intended payment must reuse the same nonce.
 */
export async function buildPayPerUseToWithNonceTx(
  user: string,
  amount: bigint,
  recipient: string,
  nonce: bigint | string
): Promise<string> {
  return buildTx(user, "pay_per_use_to_with_nonce", [
    addressVal(user),
    nativeToScVal(amount, { type: "i128" }),
    addressVal(recipient),
    nativeToScVal(nonce, { type: "u64" }),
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

export async function buildBatchChargeTx(merchantWallet: string, users: string[]): Promise<string> {
  return buildTx(merchantWallet, "batch_charge", [
    nativeToScVal(
      users.map((u) => Address.fromString(u)),
      { type: "vec" }
    ),
  ]);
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

export async function buildRepairSubscriptionTx(
  adminPublicKey: string,
  userAddress: string
): Promise<string> {
  return buildTx(adminPublicKey, "repair_subscription", [addressVal(userAddress)]);
}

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

/**
 * Builds a transaction that calls `extend_subscription_ttl(subscriber)` on the
 * contract. The transaction can be signed by anyone — no admin auth is needed.
 */
export async function buildExtendSubscriptionTtlTx(
  callerPublicKey: string,
  subscriberAddress: string
): Promise<string> {
  return buildTx(callerPublicKey, "extend_subscription_ttl", [addressVal(subscriberAddress)]);
}

/**
 * Builds a transaction that calls `set_merchant_fee_recipient(merchant, recipient)`
 * on the contract. Merchant-only.
 */
export async function buildSetMerchantFeeRecipientTx(
  merchant: string,
  recipient: string
): Promise<string> {
  return buildTx(merchant, "set_merchant_fee_recipient", [
    addressVal(merchant),
    addressVal(recipient),
  ]);
}

/**
 * Builds a transaction that calls `set_merchant_max_per_use(merchant, max_per_use)`
 * on the contract. Merchant-only.
 */
export async function buildSetMerchantMaxPerUseTx(
  merchant: string,
  maxPerUse: bigint
): Promise<string> {
  return buildTx(merchant, "set_merchant_max_per_use", [
    addressVal(merchant),
    nativeToScVal(maxPerUse, { type: "i128" }),
 * Builds a `set_metadata(user, label)` transaction that stores (or overwrites)
 * the short label attached to a subscription. Sourced from — and requires the
 * authorization of — the subscriber themselves.
 *
 * The contract caps the label at 64 UTF-8 bytes (`MetadataLabelTooLong`,
 * error 14); callers should validate client-side before building to avoid a
 * round trip that is guaranteed to fail.
 */
export async function buildSetMetadataTx(user: string, label: string): Promise<string> {
  return buildTx(user, "set_metadata", [
    addressVal(user),
    nativeToScVal(label, { type: "string" }),
  ]);
}

/**
 * Builds a `clear_metadata(user)` transaction that removes the label attached
 * to a subscription. Requires the subscriber's authorization; clearing an
 * unset label is a no-op on-chain.
 */
export async function buildClearMetadataTx(user: string): Promise<string> {
  return buildTx(user, "clear_metadata", [addressVal(user)]);
}

/**
 * Builds an `extend_trial(user, additional_seconds)` transaction that pushes a
 * subscription's trial end (its `last_charged` timestamp) further into the
 * future.
 *
 * The transaction is sourced from `caller` (typically the merchant's wallet,
 * which also funds the fee), but the contract calls `user.require_auth()` —
 * the subscriber's authorization is required too, exactly like
 * `cancel_and_refund_prorated`. Callers must surface that dual-auth caveat.
 *
 * `additionalSeconds` is bounded on-chain: at least 1 second
 * (`IntervalMustBePositive`, error 3), at most 90 days per call and never
 * beyond now + 365 days (`TrialExtensionExceedsMaximum`, error 48) — see
 * `CONTRACT_LIMITS` in constants.ts.
 */
export async function buildExtendTrialTx(
  caller: string,
  user: string,
  additionalSeconds: bigint
): Promise<string> {
  return buildTx(caller, "extend_trial", [
    addressVal(user),
    nativeToScVal(additionalSeconds, { type: "u64" }),
 * Builds an XDR transaction for `set_operator`.
 * Admin-only. Sets the emergency operator role to `operatorAddress`.
 */
export async function buildSetOperatorTx(
  adminPublicKey: string,
  operatorAddress: string
): Promise<string> {
  return buildTx(adminPublicKey, "set_operator", [addressVal(operatorAddress)]);
}

/**
 * Builds an XDR transaction for `set_operator` with `None`, clearing the
 * emergency operator role.
 * Admin-only.
 */
export async function buildClearOperatorTx(adminPublicKey: string): Promise<string> {
  return buildTx(adminPublicKey, "set_operator", [
    nativeToScVal({ tag: "None" }, { type: "option" }),
  ]);
}

/**
 * Builds an XDR transaction for `set_keeper_tip_bps`.
 * Admin-only. `bps` is the keeper tip in basis points (u32).
 */
export async function buildSetKeeperTipBpsTx(
  adminPublicKey: string,
  bps: number
): Promise<string> {
  return buildTx(adminPublicKey, "set_keeper_tip_bps", [nativeToScVal(bps, { type: "u32" })]);
 * Builds an XDR transaction for `set_max_batch_size`.
 * Admin-only. `size` is a u32.
 */
export async function buildSetMaxBatchSizeTx(
  adminPublicKey: string,
  size: number
): Promise<string> {
  return buildTx(adminPublicKey, "set_max_batch_size", [
    nativeToScVal(size, { type: "u32" }),
  ]);
}

/**
 * Builds an XDR transaction for `set_min_interval`.
 * Admin-only. `seconds` is a u64.
 */
export async function buildSetMinIntervalTx(
  adminPublicKey: string,
  seconds: bigint
): Promise<string> {
  return buildTx(adminPublicKey, "set_min_interval", [
    nativeToScVal(seconds, { type: "u64" }),
  ]);
}

/**
 * Builds an XDR transaction for `set_max_pause_seconds`.
 * Admin-only. `seconds` is a u64.
 */
export async function buildSetMaxPauseSecondsTx(
  adminPublicKey: string,
  seconds: bigint
): Promise<string> {
  return buildTx(adminPublicKey, "set_max_pause_seconds", [
    nativeToScVal(seconds, { type: "u64" }),
  ]);
}

/**
 * Builds an XDR transaction for `set_global_volume_cap`.
 * Admin-only. `cap` is an i128.
 */
export async function buildSetGlobalVolumeCapTx(
  adminPublicKey: string,
  cap: bigint
): Promise<string> {
  return buildTx(adminPublicKey, "set_global_volume_cap", [
    nativeToScVal(cap, { type: "i128" }),
  ]);
}

/**
 * Builds an XDR transaction for `set_fee_bounds`.
 * Admin-only. `minBps` and `maxBps` are u32 basis points.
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
