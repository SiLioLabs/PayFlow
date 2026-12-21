/**
 * services/reads.ts — Contract query and read functions for FlowPay
 */

import {
  Contract,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  Address,
  Account,
  xdr,
} from "@stellar/stellar-sdk";
import type { Subscription, ChargeEvent, SubscriptionValidationReport } from "../types";
import { ScValDecoder } from "./scval";
import { dedupedCall } from "./rpcCache";
import {
  getServer,
  CONTRACT_ID,
  TOKEN_CONTRACT_ID,
  NETWORK_PASSPHRASE,
  addressVal,
  horizonBaseUrl,
  simulateContractRead,
} from "./rpc";

/**
 * Shared helper: simulate a read-only contract call using the single shared
 * server instance. Returns the raw retval (or null when the simulation fails
 * or returns void).
 */
async function simulateRead(
  caller: string,
  method: string,
  args: xdr.ScVal[] = []
): Promise<xdr.ScVal | null> {
  const s = getServer();
  const contract = new Contract(CONTRACT_ID);
  const account = await s.getAccount(caller);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const result = await s.simulateTransaction(tx);
  if ("error" in result) throw new Error((result as { error: string }).error);

  const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
  if (!retval || retval.switch().name === "scvVoid") return null;
  return retval;
}

export interface MerchantSubscriber {
  subscriber: string;
  amount: string;
  interval: number;
  lastCharged: number;
  nextChargeAt: number;
}

export type BatchChargeOutcome =
  | "Charged"
  | "Skipped"
  | "NoSubscription"
  | "Inactive"
  | "Paused"
  | "GracePeriodElapsed"
  | "Failed";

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
      contract.call("batch_charge", [users.map((u) => addressVal(u))] as any)
    )
    .setTimeout(30)
    .build();

  const simResult = await s.simulateTransaction(tx);
  if ("error" in simResult) throw new Error(simResult.error);

  try {
    const retval = (simResult as any)?.result?.[0]?.retval ?? (simResult as any)?.result?.retval;
    if (!retval) return [];

    const vecItems =
      typeof retval.vec === "function"
        ? (retval.vec() as any[])
        : (retval._value?.vec ?? retval._value?.vec);

    if (!Array.isArray(vecItems)) return [];

    return vecItems.map((item: any) => {
      const variantName = item?.switch?.()?.name ?? item?.switch?.().name ?? item?.name;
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

export function getRequiredAllowance(user: string, cycles: number): Promise<bigint | null> {
  return dedupedCall(`getRequiredAllowance:${user}:${cycles}`, async () => {
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call(
          "get_required_allowance",
          addressVal(user),
          nativeToScVal(cycles, { type: "u32" })
        )
      )
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) return null;

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval) return null;

    try {
      return ScValDecoder.decodeI128(retval);
    } catch {
      return null;
    }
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
    const s = getServer();
    const contract = new Contract(CONTRACT_ID);
    const account = await s.getAccount(user);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call("get_day_start", addressVal(user)))
      .setTimeout(30)
      .build();

    const result = await s.simulateTransaction(tx);
    if ("error" in result) throw new Error((result as { error: string }).error);

    const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
    if (!retval || retval.switch().name === "scvVoid") return null;

    const type = retval.switch().name;
    if (type === "scvBool") {
      return retval.b() ? 1n : null;
    }
    try {
      const decoded = ScValDecoder.decodeOption(retval, ScValDecoder.decodeU64);
      return decoded;
    } catch {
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

    const label = await getSubscriptionMetadata(user);

    return {
      merchant: subscriptionData.merchant,
      amount: subscriptionData.amount,
      interval: subscriptionData.interval,
      last_charged: subscriptionData.last_charged,
      active: subscriptionData.active,
      paused: subscriptionData.paused,
      trial_duration: subscriptionData.trial_duration,
      label: label || undefined,
    };
  });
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
      const s = getServer();
      const contract = new Contract(CONTRACT_ID);
      const account = await s.getAccount(user);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("simulate_charge", addressVal(user)))
        .setTimeout(30)
        .build();

      const result = await s.simulateTransaction(tx);
      if ("error" in result) throw new Error((result as { error: string }).error);

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      return decodeChargeSimResult(retval);
    } catch {
      return null;
    }
  });
}

function parseEventValueField(value: any, field: string): string {
  if (!value) return "";
  const base = value._value?.[field] ?? value[field];
  if (base == null) return "";
  if (typeof base === "string") return base;
  if (typeof base === "number" || typeof base === "bigint") return base.toString();
  if (typeof base.toString === "function") return base.toString();
  return "";
}

function parseEventTime(event: any): number {
  if (typeof event.ledgerCloseTime === "number") return event.ledgerCloseTime;
  if (typeof event.ledgerCloseTime === "string") return Number(event.ledgerCloseTime) || 0;
  if (typeof event.timestamp === "string") return Math.floor(Date.parse(event.timestamp) / 1000);
  return 0;
}

export async function getMerchantSubscribers(merchant: string): Promise<MerchantSubscriber[]> {
  try {
    const s = getServer();
    const response = await s.getEvents({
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
 */
export async function getBalance(
  publicKey: string,
  fields?: { asset_type?: string }
): Promise<string> {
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
      const s = getServer();
      const tokenContract = new Contract(tokenId);
      const account = await s.getAccount(owner);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(tokenContract.call("balance", addressVal(owner)))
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

export async function getChargeHistory(user: string): Promise<ChargeEvent[]> {
  try {
    const s = getServer();
    const response = await s.getEvents({
      startLedger: undefined,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: 50,
    });

    return response.events
      .filter((event: any) => {
        if (!event.topic || event.topic.length < 2) return false;
        const eventType = event.topic[0]?.toString();
        if (eventType !== "charged") return false;
        return event.topic[1]?.toString() === user;
      })
      .map((event: any) => {
        let merchant = "";
        let amount = "0";
        let timestamp = 0;

        try {
          const val = event.value;
          if (val?._value?.merchant) merchant = val._value.merchant.toString();
          if (val?._value?.amount) amount = val._value.amount.toString();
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

/**
 * Returns true if the contract is currently paused, false if not.
 * Returns null if the RPC call fails.
 */
export async function getContractPaused(): Promise<boolean | null> {
  if (!CONTRACT_ID) return null;

  try {
    const source = new Account(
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

  const pausedVal = await simCall("is_contract_paused");
  if (pausedVal && pausedVal.switch().name !== "scvVoid") {
    report.contractPaused = pausedVal.b?.() ?? false;
  }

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

export interface ProtocolStats {
  activeCount: bigint;
  feeBps: number;
  feeCollector: string | null;
  gracePeriod: bigint;
  whitelistEnabled: boolean;
  schemaVersion: number;
  contractPaused: boolean;
}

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

export interface ContractConfig {
  maxBatchSize: number;
  minInterval: bigint;
  maxPauseSeconds: bigint;
  globalVolumeCap: bigint;
  feeBounds: {
    minFeeBps: number;
    maxFeeBps: number;
  };
}

export function getContractConfig(caller: string): Promise<ContractConfig | null> {
  return dedupedCall(`getContractConfig:${caller}`, async () => {
    try {
      const retval = await simulateContractRead(caller, "get_contract_config", []);
      if (!retval || retval.switch().name === "scvVoid") return null;

      return ScValDecoder.decodeStruct<ContractConfig>(retval, {
        maxBatchSize: decodeU32,
        minInterval: (v) => ScValDecoder.decodeU64(v),
        maxPauseSeconds: (v) => ScValDecoder.decodeU64(v),
        globalVolumeCap: (v) => ScValDecoder.decodeU64(v),
        feeBounds: (v) =>
          ScValDecoder.decodeStruct(v, {
            minFeeBps: decodeU32,
            maxFeeBps: decodeU32,
          }),
      });
    } catch {
      return null;
    }
  });
}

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

  const items =
    typeof (val as any).vec === "function"
      ? ((val as any).vec() as xdr.ScVal[])
      : ((val as any)._value?.vec as xdr.ScVal[] | undefined);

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

export async function getContractAdmin(sourcePublicKey: string): Promise<string | null> {
  if (!CONTRACT_ID) throw new Error("VITE_CONTRACT_ID is not configured.");

  try {
    const retval = await simulateContractRead(sourcePublicKey, "get_admin", []);
    if (!retval || retval.switch().name === "scvVoid") return null;

    if (retval.switch().name === "scvAddress") {
      return Address.fromScVal(retval).toString();
    }

    const inner = (retval as any).value?.() ?? (retval as any)._value;
    if (inner) {
      return Address.fromScVal(inner).toString();
    }

    return null;
  } catch {
    return null;
  }
}

/** Maximum keeper tip in basis points (100% of the charge). Mirrors the contract bound. */
export const KEEPER_TIP_MAX_BPS = 10_000;

/** Minimum keeper tip in basis points. */
export const KEEPER_TIP_MIN_BPS = 0;

export async function getOperator(sourcePublicKey: string): Promise<string | null> {
  if (!CONTRACT_ID) throw new Error("VITE_CONTRACT_ID is not configured.");

  try {
    const retval = await simulateContractRead(sourcePublicKey, "get_operator", []);
    if (!retval || retval.switch().name === "scvVoid") return null;

    if (retval.switch().name === "scvAddress") {
      return Address.fromScVal(retval).toString();
    }

    const inner = (retval as any).value?.() ?? (retval as any)._value;
    if (inner) {
      return Address.fromScVal(inner).toString();
    }

    return null;
  } catch {
    return null;
  }
}

export async function getKeeperTipBps(sourcePublicKey: string): Promise<number | null> {
  if (!CONTRACT_ID) throw new Error("VITE_CONTRACT_ID is not configured.");

  try {
    const retval = await simulateContractRead(sourcePublicKey, "get_keeper_tip_bps", []);
    if (!retval || retval.switch().name === "scvVoid") return null;

    try {
      return Number(retval.u32());
    } catch {
      const inner = (retval as any).value?.() ?? (retval as any)._value;
      if (inner && typeof inner.u32 === "function") {
        return Number(inner.u32());
      }
      return null;
    }
  } catch {
    return null;
  }
}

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

function parseFixedInconsistenciesFromEventValue(value: unknown): number | null {
  if (value == null) return null;

  const raw = value as any;

  if (typeof raw === "number") return raw;
  if (typeof raw === "bigint") return Number(raw);

  const direct =
    raw?._value?.fixed_inconsistencies ?? raw?.fixed_inconsistencies ?? raw?._value ?? raw;

  if (typeof direct === "number") return direct;
  if (typeof direct === "bigint") return Number(direct);

  if (typeof direct?.u32 === "function") return Number(direct.u32());
  if (typeof direct?.toString === "function" && /^\d+$/.test(direct.toString())) {
    return Number(direct.toString());
  }

  return null;
}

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

    const response = await s.getEvents({
      startLedger: undefined,
      filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
      limit: 50,
    });

    for (const event of response.events) {
      if ((event as any).txHash !== txHash && (event as any).id !== txHash) continue;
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

const ARCHIVED_ERROR_PATTERNS = [
  /entryexpired/i,
  /entry.*expired/i,
  /archived/i,
  /ttl.*expired/i,
  /state.*expir/i,
  /-32700/,
] as const;

export function isArchivedError(err: unknown): boolean {
  const msg =
    err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err ?? "");

  return ARCHIVED_ERROR_PATTERNS.some((pattern) => pattern.test(msg));
}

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
      const retval = await simulateRead(user, "get_subscription", [addressVal(user)]);
      if (!retval) return null;

      const decoded = ScValDecoder.decodeStruct(retval, {
        token: ScValDecoder.decodeAddress,
      });
      return decoded.token;
    } catch {
      return null;
    }
  });
}

export interface ContractVersionInfo {
  version: string;
  major: number;
  minor: number;
  patch: number;
  schemaVersion: number | null;
}

export function parseContractVersion(version: string): {
  major: number;
  minor: number;
  patch: number;
} | null {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/**
 * Reads the connected contract's version (and schema version when available).
 * Cached per contract id so the version is fetched once per contract id.
 * Returns null gracefully if the views are missing or the call fails.
 */
export function getContractVersion(caller: string): Promise<ContractVersionInfo | null> {
  return dedupedCall(
    `contractVersion:${CONTRACT_ID}`,
    async () => {
      if (!CONTRACT_ID) return null;

      let version: string | null = null;
      try {
        const retval = await simulateContractRead(caller, "get_version", []);
        if (retval && retval.switch().name !== "scvVoid") {
          version = parseScString(retval);
        }
      } catch {
        version = null;
      }

      if (!version) return null;

      const parsed = parseContractVersion(version);
      if (!parsed) return null;

      let schemaVersion: number | null = null;
      try {
        const schemaRetval = await simulateContractRead(caller, "get_schema_version", []);
        if (schemaRetval && schemaRetval.switch().name !== "scvVoid") {
          const type = schemaRetval.switch().name;
          if (type === "scvU32") {
            schemaVersion = Number(schemaRetval.u32());
          } else if (type === "scvU64") {
            schemaVersion = Number(schemaRetval.u64());
          } else if (type === "scvI32") {
            schemaVersion = Number(schemaRetval.i32());
          } else {
            const asString = parseScString(schemaRetval);
            const asNumber = Number(asString);
            schemaVersion = Number.isFinite(asNumber) ? asNumber : null;
          }
        }
      } catch {
        schemaVersion = null;
      }

      return {
        version,
        major: parsed.major,
        minor: parsed.minor,
        patch: parsed.patch,
        schemaVersion,
      };
    },
    { ttlMs: 60 * 60 * 1000 }
  );
}

export function getReferral(user: string): Promise<string | null> {
  return dedupedCall(`getReferral:${user}`, async () => {
    try {
      const retval = await simulateRead(user, "get_referral", [addressVal(user)]);
      if (!retval) return null;
      return ScValDecoder.decodeAddress(retval);
    } catch {
      return null;
    }
  });
}

export function getReferrer(user: string): Promise<string | null> {
  return dedupedCall(`getReferrer:${user}`, async () => {
    try {
      const retval = await simulateRead(user, "get_referrer", [addressVal(user)]);
      if (!retval) return null;
      return ScValDecoder.decodeAddress(retval);
    } catch {
      return null;
    }
  });
}

export function getMerchantFeeRecipient(merchant: string): Promise<string | null> {
  return dedupedCall(`getMerchantFeeRecipient:${merchant}`, async () => {
    try {
      const s = getServer();
      const contract = new Contract(CONTRACT_ID);
      const account = await s.getAccount(merchant);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("get_merchant_fee_recipient", addressVal(merchant)))
        .setTimeout(30)
        .build();

      const result = await s.simulateTransaction(tx);
      if ("error" in result) return null;

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval || retval.switch().name === "scvVoid") return null;

      try {
        return ScValDecoder.decodeOption(retval, ScValDecoder.decodeAddress);
      } catch {
        try {
          return ScValDecoder.decodeAddress(retval);
        } catch {
          return null;
        }
      }
    } catch {
      return null;
    }
  });
}

export function getMerchantMaxPerUse(merchant: string): Promise<bigint | null> {
  return dedupedCall(`getMerchantMaxPerUse:${merchant}`, async () => {
    try {
      const s = getServer();
      const contract = new Contract(CONTRACT_ID);
      const account = await s.getAccount(merchant);

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call("get_merchant_max_per_use", addressVal(merchant)))
        .setTimeout(30)
        .build();

      const result = await s.simulateTransaction(tx);
      if ("error" in result) return null;

      const retval = (result as { result?: { retval?: xdr.ScVal } }).result?.retval;
      if (!retval || retval.switch().name === "scvVoid") return null;

      try {
        return ScValDecoder.decodeOption(retval, ScValDecoder.decodeI128);
      } catch {
        try {
          return ScValDecoder.decodeI128(retval);
        } catch {
          return null;
        }
      }
    } catch {
      return null;
    }
  });
}
