/**
 * MerchantSubscriberTable — sortable, filterable table of merchant subscribers.
 *
 * Columns: Subscriber Address | Amount (XLM) | Interval | Last Charged | Next Charge | Status
 * Sortable: Amount (asc/desc), Next Charge (asc/desc)
 * Filterable: All | Active | Overdue
 *
 * "Active"  = next charge is in the future (subscription is running normally)
 * "Overdue" = next charge is in the past (charge missed / effectively paused)
 *
 * Issue #660
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildCancelAndRefundTx,
  buildExtendTrialTx,
  calculateProratedRefund,
  getTrialEnd,
  type MerchantSubscriber,
} from "../stellar";
import { formatAddress, formatDateTimeShort, formatXlm } from "../utils/format";
import { debounce } from "../utils/debounce";
import { friendlyError } from "../utils/errors";
import {
  CONTRACT_LIMITS,
  SECONDS_PER_DAY,
  SECONDS_PER_WEEK,
  SECONDS_PER_MONTH,
} from "../constants";
import CopyButton from "./CopyButton";
import React from "react";
import { type MerchantSubscriber } from "../stellar";
import { formatAddress, formatXlm } from "../utils/format";
import ConfirmModal from "./ConfirmModal";
import { useMerchantSubscriberTable } from "../hooks/useMerchantSubscriberTable";
import { deriveStatus, calculateRefundPreview, parseStroops } from "../utils/subscriberTable";
import SubscriberTableFilters from "./SubscriberTableFilters";
import SubscriberTableHeader from "./SubscriberTableHeader";
import SubscriberTableRow from "./SubscriberTableRow";
import { useVirtualList } from "../hooks/useVirtualList";
import { useTransactionPreview } from "../hooks/useTransactionPreview";
import { useI18n } from "../i18n";

export { formatInterval, deriveStatus, calculateRefundPreview } from "../utils/subscriberTable";
=======

// ── Types ─────────────────────────────────────────────────────────────────────

export type SortField = "amount" | "nextCharge";
export type SortDir = "asc" | "desc";
export type StatusFilter = "all" | "active" | "overdue";

export interface SortState {
  field: SortField;
  dir: SortDir;
}

export interface MerchantSubscriberTableProps {
  subscribers: MerchantSubscriber[];
  debounceMs?: number;
  /** Connected merchant wallet. Refund actions are disabled when it does not match the row. */
  merchantKey?: string | null;
  onSign?: (xdr: string) => Promise<string>;
  onRefunded?: (sub: MerchantSubscriber, hash: string) => void;
  /** Called after a successful trial extension with the row and its new trial end. */
  onExtended?: (sub: MerchantSubscriber, newTrialEnd: number) => void;
  isPaused?: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(unixSec: number): string {
  if (!unixSec) return "—";
  return formatDateTimeShort(new Date(unixSec * 1000));
}

/**
 * Human-readable interval label. Buckets are derived from the shared
 * SECONDS_PER_* constants so the table stays in sync with BILLING_INTERVALS.
 */
export function formatInterval(secs: number): string {
  if (secs >= SECONDS_PER_MONTH) return `${Math.round(secs / SECONDS_PER_MONTH)}mo`;
  if (secs >= SECONDS_PER_WEEK) return `${Math.round(secs / SECONDS_PER_WEEK)}w`;
  if (secs >= SECONDS_PER_DAY) return `${Math.round(secs / SECONDS_PER_DAY)}d`;
  return `${secs}s`;
}

export function deriveStatus(nextChargeAt: number): "active" | "overdue" {
  const now = Math.floor(Date.now() / 1000);
  return nextChargeAt >= now ? "active" : "overdue";
}

function parseStroops(amount: string): bigint {
  try {
    return BigInt(amount || "0");
  } catch {
    return 0n;
  }
}

export function calculateRefundPreview(
  sub: MerchantSubscriber,
  nowSec: number = Math.floor(Date.now() / 1000)
): bigint {
  return calculateProratedRefund(
    parseStroops(sub.amount),
    sub.interval,
    sub.lastCharged,
    nowSec
  );
}

// ── Trial extension (#1621) ───────────────────────────────────────────────────

/**
 * Parses a whole-day trial extension input. Returns the day count, or null
 * when the input is not a non-negative integer (empty, decimal, negative…).
 */
export function parseTrialExtensionDays(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

/**
 * Validates a trial extension against the contract bounds
 * (`contract/src/trial.rs`): at least 1 second, at most 90 days per call
 * (`MAX_TRIAL_EXTENSION`), and never beyond now + 365 days in total
 * (`MAX_TOTAL_TRIAL`). The UI works in whole days, so its floor is 1 day —
 * above the contract's 1-second minimum.
 *
 * Returns a user-facing error string, or null when the input is valid.
 */
export function trialExtensionError(
  raw: string,
  currentTrialEnd: number | null,
  nowSec: number = Math.floor(Date.now() / 1000)
): string | null {
  const days = parseTrialExtensionDays(raw);
  if (days === null) return "Enter the extension in whole days.";
  if (days < 1) return "Trial extension must be at least 1 day.";

  const seconds = days * SECONDS_PER_DAY;
  if (seconds > CONTRACT_LIMITS.MAX_TRIAL_EXTENSION_SECONDS) {
    return "Trial extension cannot exceed 90 days (error 48).";
  }
  if (
    currentTrialEnd !== null &&
    currentTrialEnd + seconds > nowSec + CONTRACT_LIMITS.MAX_TOTAL_TRIAL_SECONDS
  ) {
    return "New trial end would sit more than 365 days from now (error 48).";
  }
  return null;
}

// ── Sort icon ─────────────────────────────────────────────────────────────────

function SortIcon({ field, sort }: { field: SortField; sort: SortState }) {
  if (sort.field !== field) {
    return (
      <span className="sort-icon sort-icon--inactive" aria-hidden="true">
        ⇅
      </span>
    );
  }
  return (
    <span className="sort-icon sort-icon--active" aria-hidden="true">
      {sort.dir === "asc" ? "↑" : "↓"}
    </span>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function MerchantSubscriberTable({
  subscribers,
  debounceMs = 150,
  merchantKey,
  onSign,
  onRefunded,
  onExtended,
  isPaused = false,
}: MerchantSubscriberTableProps) {
  const {
    sort,
    filter,
    refundTarget,
    refunded,
    refundError,
    refunding,
    scrollContainerRef,
    sorted,
    visibleItems,
    offsetY,
    bottomSpacerHeight,
    onScroll,
    activeCount,
    overdueCount,
    toggleSort,
    handleFilterClick,
    walletMatches,
    openRefund,
    handleConfirmRefund,
    closeRefundModal,
  } = useMerchantSubscriberTable({
    subscribers,
    debounceMs,
    merchantKey,
    onSign,
    onRefunded,
  });
  const [sort, setSort] = useState<SortState>({ field: "nextCharge", dir: "asc" });
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [appliedFilter, setAppliedFilter] = useState<StatusFilter>("all");
  const [refundTarget, setRefundTarget] = useState<MerchantSubscriber | null>(null);
  const [refunded, setRefunded] = useState<Set<string>>(() => new Set());
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);

  // Trial extension (#1621): trial end per subscriber (absent = not fetched,
  // null = contract reports no active trial).
  const [trialEnds, setTrialEnds] = useState<Record<string, number | null>>({});
  const [extendTarget, setExtendTarget] = useState<MerchantSubscriber | null>(null);
  const [extendDays, setExtendDays] = useState("1");
  const [extending, setExtending] = useState(false);
  const [extendError, setExtendError] = useState<string | null>(null);
  const [extended, setExtended] = useState<Set<string>>(() => new Set());
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const { t } = useI18n();

  // Debounced filter setter so a burst of filter changes produces a single settled render
  const debouncedSetAppliedFilter = useMemo(
    () =>
      debounce((nextFilter: StatusFilter) => {
        setAppliedFilter(nextFilter);
      }, debounceMs),
    [debounceMs]
  );

  useEffect(() => {
    return () => {
      debouncedSetAppliedFilter.cancel();
    };
  }, [debouncedSetAppliedFilter]);

  const handleFilterClick = (nextFilter: StatusFilter) => {
    setFilter(nextFilter);
    if (debounceMs <= 0) {
      debouncedSetAppliedFilter.cancel();
      setAppliedFilter(nextFilter);
    } else {
      debouncedSetAppliedFilter(nextFilter);
    }
  };

  // Reset scrollTop of the scroll container whenever items, sort, or filter changes
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [subscribers, sort, appliedFilter]);

  // Drop local refund markers for subscribers removed by a parent refresh.
  useEffect(() => {
    const current = new Set(subscribers.map((s) => s.subscriber));
    setRefunded((prev) => {
      const next = new Set([...prev].filter((address) => current.has(address)));
      return next.size === prev.size ? prev : next;
    });
  }, [subscribers]);

  // ── Trial ends (#1621) ─────────────────────────────────────────────────────
  // Fetched only once a merchant wallet can act on them; `getTrialEnd` is
  // de-duped per subscriber by services/rpcCache, and an authoritative
  // "no trial" read always wins over a cached one.
  const canExtend = Boolean(merchantKey && onSign);
  useEffect(() => {
    if (!canExtend) return;
    let cancelled = false;

    const loadTrialEnds = async () => {
      const entries = await Promise.all(
        subscribers.map(async (sub) => {
          try {
            const end = await getTrialEnd(sub.subscriber);
            return [sub.subscriber, end === null ? null : Number(end)] as const;
          } catch {
            return [sub.subscriber, null] as const;
          }
        })
      );
      if (cancelled) return;
      setTrialEnds((prev) => {
        const next: Record<string, number | null> = {};
        for (const [address, fetched] of entries) {
          const known = prev[address];
          // A de-duped read can predate a just-confirmed extension, so never
          // move a known trial end backwards.
          next[address] =
            fetched === null
              ? null
              : typeof known === "number" && known > fetched
                ? known
                : fetched;
        }
        return next;
      });
    };

    void loadTrialEnds();
    return () => {
      cancelled = true;
    };
  }, [subscribers, canExtend]);

  // ── Filter ────────────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    if (appliedFilter === "all") return subscribers;
    return subscribers.filter((s) => deriveStatus(s.nextChargeAt) === appliedFilter);
  }, [subscribers, appliedFilter]);

  // ── Sort ──────────────────────────────────────────────────────────────────
  const sorted = useMemo(() => {
    const copy = [...filtered];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sort.field === "amount") {
        // amounts are string stroops — compare as BigInt
        const aAmt = BigInt(a.amount || "0");
        const bAmt = BigInt(b.amount || "0");
        if (aAmt < bAmt) cmp = -1;
        else if (aAmt > bAmt) cmp = 1;
      } else {
        // nextCharge as unix seconds
        cmp = a.nextChargeAt - b.nextChargeAt;
      }
      // Secondary sort by subscriber address for stability
      if (cmp === 0) cmp = a.subscriber.localeCompare(b.subscriber);
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [filtered, sort]);

  // ── Virtualize the sorted/filtered rows so large lists stay smooth ──────────
  const { visibleItems, totalHeight, offsetY, onScroll } = useVirtualList(
    sorted,
    ROW_HEIGHT,
    CONTAINER_HEIGHT
  );
  const bottomSpacerHeight = Math.max(
    totalHeight - offsetY - visibleItems.length * ROW_HEIGHT,
    0
  );

  // ── Sort toggle ───────────────────────────────────────────────────────────
  function toggleSort(field: SortField) {
    setSort((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { field, dir: "asc" }
    );
  }

  function walletMatches(sub: MerchantSubscriber): boolean {
    return Boolean(merchantKey) && (!sub.merchant || sub.merchant === merchantKey);
  }

  function openRefund(sub: MerchantSubscriber) {
    if (!merchantKey || !onSign || refunded.has(sub.subscriber)) return;
    if (!walletMatches(sub)) {
      setRefundError(t("merchant.table.errorWalletMismatch"));
      return;
    }
    setRefundError(null);
    setRefundTarget(sub);
  }

  async function handleConfirmRefund() {
    const target = refundTarget;
    if (!target || !merchantKey || !onSign || refunding) return;

    if (!walletMatches(target)) {
      setRefundError(t("merchant.table.errorWalletMismatch"));
      return;
    }
    const preview = calculateRefundPreview(target);
    if (preview <= 0n) {
      setRefundError(t("merchant.table.errorNothingToRefund"));
      return;
    }

    setRefunding(true);
    setRefundError(null);
    try {
      const xdr = await buildCancelAndRefundTx(merchantKey, target.subscriber);
      const hash = await onSign(xdr);
      setRefunded((prev) => new Set(prev).add(target.subscriber));
      setRefundTarget(null);
      onRefunded?.(target, hash);
    } catch (err) {
      setRefundError(
        t("merchant.table.errorRefundFailed", {
          error: friendlyError(err instanceof Error ? err.message : String(err)),
        })
      );
    } finally {
      setRefunding(false);
    }
  }

  // ── Trial extension (#1621) ────────────────────────────────────────────────
  function openExtend(sub: MerchantSubscriber) {
    if (!merchantKey || !onSign || extending) return;
    setExtendError(null);
    setExtendDays("1");
    setExtendTarget(sub);
  }

  const targetTrialEnd = extendTarget ? (trialEnds[extendTarget.subscriber] ?? null) : null;
  const targetValidation = extendTarget ? trialExtensionError(extendDays, targetTrialEnd) : null;
  const targetDays = parseTrialExtensionDays(extendDays);
  const extendReady =
    Boolean(extendTarget && merchantKey) && targetValidation === null && targetDays !== null;

  // Simulate the extension while the modal is open so the resource fee and any
  // predicted contract failure are visible before signing (same pattern as the
  // admin batch panels). Memoized so the preview only re-runs when the inputs
  // change; it is switched off entirely while the input is invalid.
  const buildExtendPreviewXdr = useCallback(async () => {
    if (!extendTarget || !merchantKey || targetDays === null) return "";
    return buildExtendTrialTx(
      merchantKey,
      extendTarget.subscriber,
      BigInt(targetDays * SECONDS_PER_DAY)
    );
  }, [extendTarget, merchantKey, targetDays]);
  const previewState = useTransactionPreview(
    extendReady ? buildExtendPreviewXdr : null,
    extendReady
  );

  async function handleConfirmExtend() {
    const target = extendTarget;
    if (!target || !merchantKey || !onSign || extending) return;

    const validation = trialExtensionError(extendDays, trialEnds[target.subscriber] ?? null);
    if (validation) {
      setExtendError(validation);
      return;
    }
    const days = parseTrialExtensionDays(extendDays);
    if (days === null) return;
    const seconds = days * SECONDS_PER_DAY;

    setExtending(true);
    setExtendError(null);
    try {
      const xdr = await buildExtendTrialTx(merchantKey, target.subscriber, BigInt(seconds));
      await onSign(xdr);
      const currentEnd = trialEnds[target.subscriber];
      const newEnd =
        (typeof currentEnd === "number" ? currentEnd : Math.floor(Date.now() / 1000)) + seconds;
      // Optimistic update: `getTrialEnd` may still be de-duped to the
      // pre-extension value, and the fetch effect never moves ends backwards.
      setTrialEnds((prev) => ({ ...prev, [target.subscriber]: newEnd }));
      setExtended((prev) => new Set(prev).add(target.subscriber));
      setExtendTarget(null);
      onExtended?.(target, newEnd);
    } catch (err) {
      setExtendError(
        `Trial extension failed: ${friendlyError(err instanceof Error ? err.message : String(err))}`
      );
    } finally {
      setExtending(false);
    }
  }

  // ── Filter counts ─────────────────────────────────────────────────────────
  const activeCount = useMemo(
    () => subscribers.filter((s) => deriveStatus(s.nextChargeAt) === "active").length,
    [subscribers]
  );
  const overdueCount = useMemo(
    () => subscribers.filter((s) => deriveStatus(s.nextChargeAt) === "overdue").length,
    [subscribers]
  );

  // ── Empty state ───────────────────────────────────────────────────────────
  if (subscribers.length === 0) {
    return (
      <div className="mst-empty" data-testid="mst-empty-state">
        <p className="text-muted">{t("merchant.table.emptyState")}</p>
      </div>
    );
  }

  return (
    <>
      <div className="mst-wrapper">
        {/* Filter tabs */}
      <SubscriberTableFilters
        total={subscribers.length}
        activeCount={activeCount}
        overdueCount={overdueCount}
        filter={filter}
        onFilterClick={handleFilterClick}
      />
      <div
        className="mst-filters"
        role="group"
        aria-label={t("merchant.table.filterGroupLabel")}
      >
        {(["all", "active", "overdue"] as StatusFilter[]).map((f) => {
          const label =
            f === "all"
              ? t("merchant.table.filterAll", { count: subscribers.length })
              : f === "active"
                ? t("merchant.table.filterActive", { count: activeCount })
                : t("merchant.table.filterOverdue", { count: overdueCount });
          return (
            <button
              key={f}
              className={`mst-filter-btn${filter === f ? " mst-filter-btn--active" : ""}`}
              onClick={() => handleFilterClick(f)}
              aria-pressed={filter === f}
              aria-label={t("merchant.table.filterAriaLabel", { label })}
            >
              {label}
            </button>
          );
        })}
      </div>

      {refundError && !refundTarget && (
        <p className="mst-refund-error text-error" role="alert" data-testid="mst-refund-error">
          {refundError}
        </p>
      )}

      {/* No results after filtering */}
      {sorted.length === 0 && (
        <p className="text-muted mst-no-results" data-testid="mst-no-results">
          {t("merchant.table.noResults")}
        </p>
      )}

      {/* Table */}
      {sorted.length > 0 && (
        <div
          className="mst-scroll-container"
          ref={scrollContainerRef}
          onScroll={onScroll}
          style={{ maxHeight: CONTAINER_HEIGHT, overflowY: "auto" }}
        >
          <table
            className="mst-table"
            aria-label={t("merchant.table.tableAriaLabel")}
            aria-rowcount={sorted.length}
          >
            <SubscriberTableHeader sort={sort} onToggleSort={toggleSort} />
            <thead>
              <tr className="mst-head-row">
                <th scope="col" className="mst-th">
                  {t("merchant.table.colSubscriberAddress")}
                </th>
                <th
                  scope="col"
                  className="mst-th mst-th--sortable"
                  onClick={() => toggleSort("amount")}
                  aria-sort={
                    sort.field === "amount"
                      ? sort.dir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && toggleSort("amount")}
                  role="columnheader"
                >
                  {t("merchant.table.colAmount")}
                  <SortIcon field="amount" sort={sort} />
                </th>
                <th scope="col" className="mst-th">
                  {t("merchant.table.colInterval")}
                </th>
                <th scope="col" className="mst-th">
                  {t("merchant.table.colLastCharged")}
                </th>
                <th
                  scope="col"
                  className="mst-th mst-th--sortable"
                  onClick={() => toggleSort("nextCharge")}
                  aria-sort={
                    sort.field === "nextCharge"
                      ? sort.dir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && toggleSort("nextCharge")}
                  role="columnheader"
                >
                  {t("merchant.table.colNextCharge")}
                  <SortIcon field="nextCharge" sort={sort} />
                </th>
                <th scope="col" className="mst-th">
                  {t("merchant.table.colStatus")}
                </th>
                <th scope="col" className="mst-th">
                  {t("merchant.table.colActions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {offsetY > 0 && (
                <tr aria-hidden="true" style={{ height: offsetY }}>
                  <td colSpan={7} style={{ padding: 0, border: "none" }} />
                </tr>
              )}
              {visibleItems.map(({ item: sub, index }) => (
                <SubscriberTableRow
                  key={sub.subscriber}
                  sub={sub}
                  index={index}
                  isRefunded={refunded.has(sub.subscriber)}
                  walletMatchesRow={walletMatches(sub)}
                  isPaused={isPaused}
                  refunding={refunding}
                  canRefund={Boolean(merchantKey && onSign)}
                  onRefund={openRefund}
                />
              ))}
              {visibleItems.map(({ item: sub, index }) => {
                const status = deriveStatus(sub.nextChargeAt);
                const preview = calculateRefundPreview(sub);
                const isRefunded = refunded.has(sub.subscriber);
                const walletMatchesRow = walletMatches(sub);
                const nowSec = Math.floor(Date.now() / 1000);
                const trialEnd = trialEnds[sub.subscriber] ?? null;
                const inTrial = trialEnd !== null && trialEnd > nowSec;
                const refundHint = isRefunded
                  ? t("merchant.table.hintRefundIssued")
                  : !walletMatchesRow
                    ? t("merchant.table.hintWalletMismatch")
                    : preview <= 0n
                      ? t("merchant.table.hintNothingToRefund")
                      : isPaused
                        ? t("merchant.table.hintUnavailableMaintenance")
                        : t("merchant.table.hintEstimatedRefund", {
                            amount: formatXlm(preview),
                          });
                return (
                  <tr
                    key={sub.subscriber}
                    className={`mst-row mst-row--${status}`}
                    data-testid={`mst-row-${sub.subscriber}`}
                    aria-rowindex={index + 1}
                  >
                    {/* Subscriber address */}
                    <td className="mst-cell mst-cell--address">
                      <span className="mst-address">{formatAddress(sub.subscriber, 8, 6)}</span>
                      <CopyButton
                        text={sub.subscriber}
                        ariaLabel={t("merchant.table.copyAddressAriaLabel", {
                          address: sub.subscriber,
                        })}
                      />
                    </td>

                    {/* Amount */}
                    <td className="mst-cell mst-cell--amount">{formatXlm(sub.amount)}</td>

                    {/* Interval */}
                    <td className="mst-cell">{formatInterval(sub.interval)}</td>

                    {/* Last charged */}
                    <td className="mst-cell mst-cell--date">{formatDate(sub.lastCharged)}</td>

                    {/* Next charge */}
                    <td className="mst-cell mst-cell--date">{formatDate(sub.nextChargeAt)}</td>

                    {/* Status badge */}
                    <td className="mst-cell">
                      <span
                        className={`mst-status-badge mst-status-badge--${isRefunded ? "refunded" : status}`}
                        aria-label={
                          isRefunded
                            ? t("merchant.table.statusAriaRefunded")
                            : t("merchant.table.statusAriaLabel", { status })
                        }
                      >
                        {isRefunded
                          ? t("merchant.table.statusRefunded")
                          : status === "active"
                            ? t("merchant.table.statusActive")
                            : t("merchant.table.statusOverdue")}
                      </span>
                    </td>

                    {/* Refund action */}
                    <td className="mst-cell">
                      {merchantKey && onSign && (
                        <>
                          <button
                            type="button"
                            className="btn-secondary mst-refund-btn"
                            data-testid={`mst-refund-${sub.subscriber}`}
                            aria-label={t("merchant.table.refundButtonAriaLabel", {
                              address: sub.subscriber,
                            })}
                            title={refundHint}
                            disabled={
                              isPaused ||
                              !walletMatchesRow ||
                              preview <= 0n ||
                              isRefunded ||
                              refunding
                            }
                            onClick={() => openRefund(sub)}
                          >
                            {isRefunded
                              ? t("merchant.table.statusRefunded")
                              : preview > 0n
                                ? t("merchant.table.refundButton", {
                                    amount: formatXlm(preview),
                                  })
                                : t("merchant.table.noRefund")}
                          </button>
                          {(!walletMatchesRow || preview <= 0n) && !isRefunded && (
                            <span className="mst-refund-hint text-error">{refundHint}</span>
                          )}
                        </>
                      )}

                      {/* Trial extension action (#1621) — only for subscribers
                          whose contract-reported trial end is still ahead. */}
                      {merchantKey && onSign && inTrial && trialEnd !== null && (
                        <button
                          type="button"
                          className="btn-secondary mst-extend-btn"
                          data-testid={`mst-extend-trial-${sub.subscriber}`}
                          aria-label={`Extend trial for subscriber ${sub.subscriber}`}
                          title={
                            isPaused
                              ? "Unavailable during maintenance"
                              : `Trial ends ${formatDate(trialEnd)}`
                          }
                          disabled={isPaused || extending}
                          onClick={() => openExtend(sub)}
                        >
                          {extended.has(sub.subscriber) ? "Trial extended" : "Extend trial"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {bottomSpacerHeight > 0 && (
                <tr aria-hidden="true" style={{ height: bottomSpacerHeight }}>
                  <td colSpan={7} style={{ padding: 0, border: "none" }} />
                </tr>
              )}
            </tbody>
            </table>
          </div>
        )}
      </div>

      {refundTarget && (
        <ConfirmModal
          message={t("merchant.table.confirmMessage")}
          onConfirm={handleConfirmRefund}
          onCancel={closeRefundModal}
          confirmDisabled={
            refunding ||
            isPaused ||
            !walletMatches(refundTarget) ||
            calculateRefundPreview(refundTarget) <= 0n
          }
          confirmTestId="mst-refund-confirm"
          cancelTestId="mst-refund-cancel"
          confirmLabel={
            refunding
              ? t("merchant.table.confirmRefunding")
              : t("merchant.table.confirmCancelRefund")
          }
        >
          <div className="mst-refund-summary" data-testid="mst-refund-preview">
            <div className="flex-between">
              <span className="text-sm text-muted">{t("merchant.table.summarySubscriber")}</span>
              <span className="text-mono">{formatAddress(refundTarget.subscriber, 8, 6)}</span>
            </div>
            <div className="flex-between">
              <span className="text-sm text-muted">{t("merchant.table.summaryCurrentCharge")}</span>
              <span className="text-mono">{formatXlm(parseStroops(refundTarget.amount))}</span>
            </div>
            <div className="flex-between">
              <span className="text-sm text-muted">{t("merchant.table.summaryEstimatedRefund")}</span>
              <strong className="text-mono" data-testid="mst-refund-amount">
                {formatXlm(calculateRefundPreview(refundTarget))}
              </strong>
            </div>
            <p className="text-sm text-muted">{t("merchant.table.summaryNote")}</p>
          </div>
          {refundError && (
            <p className="text-error" role="alert" data-testid="mst-refund-modal-error">
              {refundError}
            </p>
          )}
        </ConfirmModal>
      )}

      {extendTarget && (
        <ConfirmModal
          message="Extend this subscriber's trial?"
          onConfirm={handleConfirmExtend}
          onCancel={() => {
            if (!extending) {
              setExtendTarget(null);
              setExtendError(null);
            }
          }}
          confirmDisabled={extending || targetValidation !== null || targetTrialEnd === null}
          confirmTestId="mst-extend-confirm"
          cancelTestId="mst-extend-cancel"
          confirmLabel={extending ? "Extending…" : "Extend trial"}
          previewState={extendReady ? previewState : null}
        >
          <div className="mst-trial-summary" data-testid="mst-extend-summary">
            <div className="mst-trial-input-row">
              <label className="text-sm text-muted" htmlFor="mst-extend-days-input">
                Extend by
              </label>
              <input
                id="mst-extend-days-input"
                type="number"
                className="mst-trial-input"
                data-testid="mst-extend-days"
                min={1}
                max={Math.floor(CONTRACT_LIMITS.MAX_TRIAL_EXTENSION_SECONDS / SECONDS_PER_DAY)}
                step={1}
                value={extendDays}
                onChange={(e) => {
                  setExtendDays(e.target.value);
                  setExtendError(null);
                }}
                disabled={extending}
              />
              <span className="text-sm text-muted">day(s)</span>
            </div>

            <div className="flex-between">
              <span className="text-sm text-muted">Trial ends</span>
              <span className="text-mono" data-testid="mst-trial-current">
                {targetTrialEnd !== null ? formatDate(targetTrialEnd) : "—"}
              </span>
            </div>
            <div className="flex-between">
              <span className="text-sm text-muted">New trial end</span>
              <strong className="text-mono" data-testid="mst-trial-next">
                {targetTrialEnd !== null && targetDays !== null
                  ? formatDate(targetTrialEnd + targetDays * SECONDS_PER_DAY)
                  : "—"}
              </strong>
            </div>

            <p className="text-sm text-muted">
              The contract requires the subscriber's authorization in addition to the
              connected wallet that funds this transaction. Each extension is capped at
              90 days, and the trial end can never sit more than 365 days from now.
            </p>
          </div>

          {targetValidation && (
            <p className="text-error" role="alert" data-testid="mst-extend-error">
              {targetValidation}
            </p>
          )}
          {extendError && (
            <p className="text-error" role="alert" data-testid="mst-extend-modal-error">
              {extendError}
            </p>
          )}
        </ConfirmModal>
      )}
    </>
  );
}
