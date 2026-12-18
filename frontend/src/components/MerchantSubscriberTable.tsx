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
import React from "react";
import { type MerchantSubscriber } from "../stellar";
import { formatAddress, formatXlm } from "../utils/format";
import ConfirmModal from "./ConfirmModal";
import { useMerchantSubscriberTable } from "../hooks/useMerchantSubscriberTable";
import { deriveStatus, calculateRefundPreview, parseStroops } from "../utils/subscriberTable";
import SubscriberTableFilters from "./SubscriberTableFilters";
import SubscriberTableHeader from "./SubscriberTableHeader";
import SubscriberTableRow from "./SubscriberTableRow";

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
  isPaused?: boolean;
}

// ── Main component ────────────────────────────────────────────────────────────

export default function MerchantSubscriberTable({
  subscribers,
  debounceMs = 150,
  merchantKey,
  onSign,
  onRefunded,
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

  // ── Empty state ───────────────────────────────────────────────────────────
  if (subscribers.length === 0) {
    return (
      <div className="mst-empty" data-testid="mst-empty-state">
        <p className="text-muted">
          No subscribers yet. Share your merchant address to get started.
        </p>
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

      {refundError && !refundTarget && (
        <p className="mst-refund-error text-error" role="alert" data-testid="mst-refund-error">
          {refundError}
        </p>
      )}

      {/* No results after filtering */}
      {sorted.length === 0 && (
        <p className="text-muted mst-no-results" data-testid="mst-no-results">
          No subscribers match the selected filter.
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
            aria-label="Merchant subscriber list"
            aria-rowcount={sorted.length}
          >
            <SubscriberTableHeader sort={sort} onToggleSort={toggleSort} />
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
          message={`Cancel this subscription and refund the unused period?`}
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
          confirmLabel={refunding ? "Refunding…" : "Cancel & refund"}
        >
          <div className="mst-refund-summary" data-testid="mst-refund-preview">
            <div className="flex-between">
              <span className="text-sm text-muted">Subscriber</span>
              <span className="text-mono">{formatAddress(refundTarget.subscriber, 8, 6)}</span>
            </div>
            <div className="flex-between">
              <span className="text-sm text-muted">Current charge</span>
              <span className="text-mono">{formatXlm(parseStroops(refundTarget.amount))}</span>
            </div>
            <div className="flex-between">
              <span className="text-sm text-muted">Estimated refund</span>
              <strong className="text-mono" data-testid="mst-refund-amount">
                {formatXlm(calculateRefundPreview(refundTarget))}
              </strong>
            </div>
            <p className="text-sm text-muted">
              The contract requires both merchant and subscriber authorization. Refunds are
              merchant-funded and the subscription is cancelled in the same transaction.
            </p>
          </div>
          {refundError && (
            <p className="text-error" role="alert" data-testid="mst-refund-modal-error">
              {refundError}
            </p>
          )}
        </ConfirmModal>
      )}
    </>
  );
}
