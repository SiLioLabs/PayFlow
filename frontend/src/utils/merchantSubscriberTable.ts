import type { Subscription } from '../types';

export type SubscriberStatus = 'active' | 'expired' | 'cancelled' | 'paused';

export interface RefundPreview {
  refundableAmount: number;
  refundableStroops: bigint;
  feeAmount: number;
  feeStroops: bigint;
  netAmount: number;
  netStroops: bigint;
  percentRefunded: number;
}

export interface SubscriberFilter {
  search?: string;
  status?: SubscriberStatus | 'all';
  minAmount?: number;
  maxAmount?: number;
  startDate?: string;
  endDate?: string;
}

export type SubscriberSortField =
  | 'createdAt'
  | 'amount'
  | 'status'
  | 'subscriber'
  | 'nextPayment';

export type SortDirection = 'asc' | 'desc';

const STROOPS_PER_UNIT = 10_000_000;

/**
 * Format a date string or Date into a human readable date.
 */
export function formatDate(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Format an interval in seconds into a human readable string.
 */
export function formatInterval(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }

  const units: Array<[number, string]> = [
    [60 * 60 * 24 * 365, 'year'],
    [60 * 60 * 24 * 30, 'month'],
    [60 * 60 * 24 * 7, 'week'],
    [60 * 60 * 24, 'day'],
    [60 * 60, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ];

  for (const [unitSeconds, label] of units) {
    if (seconds >= unitSeconds) {
      const count = Math.round(seconds / unitSeconds);
      if (count === 1) return `1 ${label}`;
      return `${count} ${label}s`;
    }
  }

  return `${seconds} seconds`;
}

/**
 * Derive the display status of a subscription.
 */
export function deriveStatus(
  subscription: Pick<Subscription, 'status' | 'nextPaymentDate' | 'endDate'> & {
    cancelledAt?: string | null;
  },
  now: Date = new Date(),
): SubscriberStatus {
  const rawStatus = (subscription.status ?? '').toString().toLowerCase();

  if (rawStatus === 'cancelled' || rawStatus === 'canceled' || subscription.cancelledAt) {
    return 'cancelled';
  }
  if (rawStatus === 'paused' || rawStatus === 'suspended') {
    return 'paused';
  }

  const expiryCandidate = subscription.endDate ?? subscription.nextPaymentDate;
  if (expiryCandidate) {
    const expiry = new Date(expiryCandidate);
    if (!Number.isNaN(expiry.getTime()) && expiry.getTime() < now.getTime()) {
      return 'expired';
    }
  }

  if (rawStatus === 'expired') return 'expired';
  if (rawStatus === 'active' || rawStatus === '') return 'active';

  return 'active';
}

/**
 * Parse a stroops value (string, number or bigint) into a bigint.
 */
export function parseStroops(value: string | number | bigint | null | undefined): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0n;
    return BigInt(Math.trunc(value));
  }
  const trimmed = value.trim();
  if (trimmed === '') return 0n;
  try {
    return BigInt(trimmed);
  } catch {
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return 0n;
    return BigInt(Math.trunc(parsed));
  }
}

/**
 * Convert stroops to a decimal number of units.
 */
export function stroopsToUnits(stroops: bigint | string | number): number {
  return Number(parseStroops(stroops)) / STROOPS_PER_UNIT;
}

/**
 * Calculate a refund preview for a subscription.
 */
export function calculateRefundPreview(
  subscription: Pick<Subscription, 'amount' | 'interval' | 'nextPaymentDate' | 'createdAt'> & {
    endDate?: string | null;
  },
  now: Date = new Date(),
  feePercent = 0,
): RefundPreview {
  const totalStroops = parseStroops(subscription.amount);
  const totalAmount = stroopsToUnits(totalStroops);

  const intervalSeconds = Number(subscription.interval) || 0;
  const start = subscription.createdAt ? new Date(subscription.createdAt) : null;
  const end = subscription.endDate
    ? new Date(subscription.endDate)
    : subscription.nextPaymentDate
      ? new Date(subscription.nextPaymentDate)
      : null;

  let percentRefunded = 0;

  if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
    const total = end.getTime() - start.getTime();
    const elapsed = now.getTime() - start.getTime();
    if (total > 0) {
      const remaining = Math.min(Math.max(total - elapsed, 0), total);
      percentRefunded = remaining / total;
    }
  } else if (intervalSeconds > 0 && subscription.nextPaymentDate) {
    const next = new Date(subscription.nextPaymentDate);
    if (!Number.isNaN(next.getTime())) {
      const remaining = Math.max(next.getTime() - now.getTime(), 0);
      percentRefunded = Math.min(remaining / (intervalSeconds * 1000), 1);
    }
  }

  const refundableStroops = BigInt(Math.floor(Number(totalStroops) * percentRefunded));
  const feeStroops = BigInt(Math.floor(Number(refundableStroops) * (feePercent / 100)));
  const netStroops = refundableStroops - feeStroops;

  return {
    refundableAmount: stroopsToUnits(refundableStroops),
    refundableStroops,
    feeAmount: stroopsToUnits(feeStroops),
    feeStroops,
    netAmount: stroopsToUnits(netStroops),
    netStroops,
    percentRefunded: Math.round(percentRefunded * 100),
  };
}

/**
 * Determine whether a subscription matches the given filter.
 */
export function matchesSubscriberFilter(
  subscription: Subscription,
  filter: SubscriberFilter,
  now: Date = new Date(),
): boolean {
  const { search, status, minAmount, maxAmount, startDate, endDate } = filter;

  if (status && status !== 'all') {
    if (deriveStatus(subscription, now) !== status) return false;
  }

  if (search && search.trim() !== '') {
    const needle = search.trim().toLowerCase();
    const haystack = [
      subscription.subscriber,
      subscription.id,
      subscription.planId,
      subscription.merchant,
    ]
      .filter((v) => v !== undefined && v !== null)
      .map((v) => String(v).toLowerCase())
      .join(' ');
    if (!haystack.includes(needle)) return false;
  }

  const amount = stroopsToUnits(subscription.amount);
  if (minAmount !== undefined && amount < minAmount) return false;
  if (maxAmount !== undefined && amount > maxAmount) return false;

  if (startDate) {
    const created = subscription.createdAt ? new Date(subscription.createdAt) : null;
    const from = new Date(startDate);
    if (created && !Number.isNaN(created.getTime()) && !Number.isNaN(from.getTime())) {
      if (created.getTime() < from.getTime()) return false;
    }
  }

  if (endDate) {
    const created = subscription.createdAt ? new Date(subscription.createdAt) : null;
    const to = new Date(endDate);
    if (created && !Number.isNaN(created.getTime()) && !Number.isNaN(to.getTime())) {
      if (created.getTime() > to.getTime()) return false;
    }
  }

  return true;
}

/**
 * Filter a list of subscriptions.
 */
export function filterSubscribers(
  subscriptions: Subscription[],
  filter: SubscriberFilter,
  now: Date = new Date(),
): Subscription[] {
  return subscriptions.filter((s) => matchesSubscriberFilter(s, filter, now));
}

/**
 * Comparator for sorting subscribers.
 */
export function compareSubscribers(
  a: Subscription,
  b: Subscription,
  field: SubscriberSortField,
  direction: SortDirection = 'asc',
  now: Date = new Date(),
): number {
  const dir = direction === 'desc' ? -1 : 1;

  let result = 0;

  switch (field) {
    case 'amount': {
      const av = parseStroops(a.amount);
      const bv = parseStroops(b.amount);
      result = av < bv ? -1 : av > bv ? 1 : 0;
      break;
    }
    case 'status': {
      const av = deriveStatus(a, now);
      const bv = deriveStatus(b, now);
      result = av.localeCompare(bv);
      break;
    }
    case 'subscriber': {
      result = String(a.subscriber ?? '').localeCompare(String(b.subscriber ?? ''));
      break;
    }
    case 'nextPayment': {
      const av = a.nextPaymentDate ? new Date(a.nextPaymentDate).getTime() : 0;
      const bv = b.nextPaymentDate ? new Date(b.nextPaymentDate).getTime() : 0;
      result = av - bv;
      break;
    }
    case 'createdAt':
    default: {
      const av = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bv = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      result = av - bv;
      break;
    }
  }

  return result * dir;
}

/**
 * Sort a list of subscriptions without mutating the input.
 */
export function sortSubscribers(
  subscriptions: Subscription[],
  field: SubscriberSortField,
  direction: SortDirection = 'asc',
  now: Date = new Date(),
): Subscription[] {
  return [...subscriptions].sort((a, b) => compareSubscribers(a, b, field, direction, now));
}

/**
 * Apply filtering and sorting in one pass.
 */
export function applySubscriberQuery(
  subscriptions: Subscription[],
  filter: SubscriberFilter,
  sortField: SubscriberSortField,
  sortDirection: SortDirection,
  now: Date = new Date(),
): Subscription[] {
  return sortSubscribers(filterSubscribers(subscriptions, filter, now), sortField, sortDirection, now);
}