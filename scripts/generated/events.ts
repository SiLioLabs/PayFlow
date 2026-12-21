/**
 * AUTO-GENERATED FILE — DO NOT EDIT BY HAND.
 *
 * Generated from the contract ABI (`stellar contract info interface`) by
 * `scripts/generate-types.sh`. Any manual changes will be overwritten.
 *
 * Regenerate with:
 *   ./scripts/generate-types.sh
 *
 * Source of truth: contract/src/events.rs
 */

export interface RawEvent {
  topics: unknown[];
  value: unknown;
}

/** Trailing schema marker appended to event topics by the contract. */
export const SCHEMA_MARKER_V2 = "v2";

export interface SubscribedEvent {
  type: "subscribed";
  subscriber: string;
  merchant: string;
  plan_id: string;
  amount: bigint;
  ledger: number;
}

export interface ChargedEvent {
  type: "charged";
  subscriber: string;
  merchant: string;
  plan_id: string;
  amount: bigint;
  ledger: number;
}

export interface CancelledEvent {
  type: "cancelled";
  subscriber: string;
  merchant: string;
  plan_id: string;
  ledger: number;
}

export interface CancelledWithRefundEvent {
  type: "cancelled_with_refund";
  subscriber: string;
  merchant: string;
  plan_id: string;
  refund_amount: bigint;
  ledger: number;
}

export interface PayPerUseEvent {
  type: "pay_per_use";
  subscriber: string;
  merchant: string;
  amount: bigint;
  ledger: number;
}

export interface BatchChargeSkipsEvent {
  type: "batch_charge_skips";
  merchant: string;
  skipped: number;
  ledger: number;
}

export interface MetadataSetEvent {
  type: "metadata_set";
  merchant: string;
  key: string;
  value: string;
  ledger: number;
}

export interface MetadataClearedEvent {
  type: "metadata_cleared";
  merchant: string;
  key: string;
  ledger: number;
}

export interface MerchantRevenueResetEvent {
  type: "merchant_revenue_reset";
  merchant: string;
  ledger: number;
}

export interface MerchantRevenuePrunedEvent {
  type: "merchant_revenue_pruned";
  merchant: string;
  ledger: number;
}

export interface AdminChangedEvent {
  type: "admin_changed";
  old_admin: string;
  new_admin: string;
  ledger: number;
}

export interface PausedEvent {
  type: "paused";
  admin: string;
  ledger: number;
}

export interface UnpausedEvent {
  type: "unpaused";
  admin: string;
  ledger: number;
}

export interface PolicyUpdatedEvent {
  type: "policy_updated";
  admin: string;
  policy: string;
  ledger: number;
}

export interface UnknownEvent {
  type: "unknown";
  topics: unknown[];
  value: unknown;
}

export type ContractEvent =
  | SubscribedEvent
  | ChargedEvent
  | CancelledEvent
  | CancelledWithRefundEvent
  | PayPerUseEvent
  | BatchChargeSkipsEvent
  | MetadataSetEvent
  | MetadataClearedEvent
  | MerchantRevenueResetEvent
  | MerchantRevenuePrunedEvent
  | AdminChangedEvent
  | PausedEvent
  | UnpausedEvent
  | PolicyUpdatedEvent
  | UnknownEvent;

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return fallback;
  return String(value);
}

function asBigInt(value: unknown, fallback = 0n): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(Math.trunc(value));
  if (typeof value === "string" && value.trim() !== "") {
    try {
      return BigInt(value);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function topicString(topics: unknown[], index: number): string | undefined {
  const raw = topics[index];
  if (raw === undefined || raw === null) return undefined;
  return asString(raw);
}

/**
 * Strips the trailing `v2` schema marker from the topic list, if present.
 */
export function normalizeTopics(topics: unknown[]): unknown[] {
  if (topics.length > 0 && topics[topics.length - 1] === SCHEMA_MARKER_V2) {
    return topics.slice(0, -1);
  }
  return topics;
}

export function decodeSubscribed(topics: unknown[], value: unknown): SubscribedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "subscribed",
    subscriber: asString(v.subscriber ?? topicString(t, 1)),
    merchant: asString(v.merchant ?? topicString(t, 2)),
    plan_id: asString(v.plan_id ?? topicString(t, 3)),
    amount: asBigInt(v.amount),
    ledger: asNumber(v.ledger),
  };
}

export function decodeCharged(topics: unknown[], value: unknown): ChargedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "charged",
    subscriber: asString(v.subscriber ?? topicString(t, 1)),
    merchant: asString(v.merchant ?? topicString(t, 2)),
    plan_id: asString(v.plan_id ?? topicString(t, 3)),
    amount: asBigInt(v.amount),
    ledger: asNumber(v.ledger),
  };
}

export function decodeCancelled(topics: unknown[], value: unknown): CancelledEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "cancelled",
    subscriber: asString(v.subscriber ?? topicString(t, 1)),
    merchant: asString(v.merchant ?? topicString(t, 2)),
    plan_id: asString(v.plan_id ?? topicString(t, 3)),
    ledger: asNumber(v.ledger),
  };
}

export function decodeCancelledWithRefund(
  topics: unknown[],
  value: unknown,
): CancelledWithRefundEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "cancelled_with_refund",
    subscriber: asString(v.subscriber ?? topicString(t, 1)),
    merchant: asString(v.merchant ?? topicString(t, 2)),
    plan_id: asString(v.plan_id ?? topicString(t, 3)),
    refund_amount: asBigInt(v.refund_amount),
    ledger: asNumber(v.ledger),
  };
}

export function decodePayPerUse(topics: unknown[], value: unknown): PayPerUseEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "pay_per_use",
    subscriber: asString(v.subscriber ?? topicString(t, 1)),
    merchant: asString(v.merchant ?? topicString(t, 2)),
    amount: asBigInt(v.amount),
    ledger: asNumber(v.ledger),
  };
}

export function decodeBatchChargeSkips(
  topics: unknown[],
  value: unknown,
): BatchChargeSkipsEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "batch_charge_skips",
    merchant: asString(v.merchant ?? topicString(t, 1)),
    skipped: asNumber(v.skipped),
    ledger: asNumber(v.ledger),
  };
}

export function decodeMetadataSet(topics: unknown[], value: unknown): MetadataSetEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "metadata_set",
    merchant: asString(v.merchant ?? topicString(t, 1)),
    key: asString(v.key ?? topicString(t, 2)),
    value: asString(v.value),
    ledger: asNumber(v.ledger),
  };
}

export function decodeMetadataCleared(
  topics: unknown[],
  value: unknown,
): MetadataClearedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "metadata_cleared",
    merchant: asString(v.merchant ?? topicString(t, 1)),
    key: asString(v.key ?? topicString(t, 2)),
    ledger: asNumber(v.ledger),
  };
}

export function decodeMerchantRevenueReset(
  topics: unknown[],
  value: unknown,
): MerchantRevenueResetEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "merchant_revenue_reset",
    merchant: asString(v.merchant ?? topicString(t, 1)),
    ledger: asNumber(v.ledger),
  };
}

export function decodeMerchantRevenuePruned(
  topics: unknown[],
  value: unknown,
): MerchantRevenuePrunedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "merchant_revenue_pruned",
    merchant: asString(v.merchant ?? topicString(t, 1)),
    ledger: asNumber(v.ledger),
  };
}

export function decodeAdminChanged(topics: unknown[], value: unknown): AdminChangedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "admin_changed",
    old_admin: asString(v.old_admin ?? topicString(t, 1)),
    new_admin: asString(v.new_admin ?? topicString(t, 2)),
    ledger: asNumber(v.ledger),
  };
}

export function decodePaused(topics: unknown[], value: unknown): PausedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "paused",
    admin: asString(v.admin ?? topicString(t, 1)),
    ledger: asNumber(v.ledger),
  };
}

export function decodeUnpaused(topics: unknown[], value: unknown): UnpausedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "unpaused",
    admin: asString(v.admin ?? topicString(t, 1)),
    ledger: asNumber(v.ledger),
  };
}

export function decodePolicyUpdated(
  topics: unknown[],
  value: unknown,
): PolicyUpdatedEvent {
  const t = normalizeTopics(topics);
  const v = asRecord(value);
  return {
    type: "policy_updated",
    admin: asString(v.admin ?? topicString(t, 1)),
    policy: asString(v.policy ?? topicString(t, 2)),
    ledger: asNumber(v.ledger),
  };
}

type Decoder = (topics: unknown[], value: unknown) => ContractEvent;

const DECODERS: Record<string, Decoder> = {
  subscribed: decodeSubscribed,
  charged: decodeCharged,
  cancelled: decodeCancelled,
  cancelled_with_refund: decodeCancelledWithRefund,
  pay_per_use: decodePayPerUse,
  batch_charge_skips: decodeBatchChargeSkips,
  metadata_set: decodeMetadataSet,
  metadata_cleared: decodeMetadataCleared,
  merchant_revenue_reset: decodeMerchantRevenueReset,
  merchant_revenue_pruned: decodeMerchantRevenuePruned,
  admin_changed: decodeAdminChanged,
  paused: decodePaused,
  unpaused: decodeUnpaused,
  policy_updated: decodePolicyUpdated,
};

/**
 * Dispatches a raw contract event to its typed decoder.
 * Unknown event names are returned as an `unknown` variant carrying the raw
 * `topics` and `value` so callers can log them rather than dropping them.
 */
export function decodeEvent(event: RawEvent): ContractEvent {
  const topics = Array.isArray(event.topics) ? event.topics : [];
  const normalized = normalizeTopics(topics);
  const name = topicString(normalized, 0) ?? "";
  const decoder = DECODERS[name];
  if (!decoder) {
    return { type: "unknown", topics, value: event.value };
  }
  return decoder(topics, event.value);
}

export const KNOWN_EVENT_NAMES = Object.keys(DECODERS);