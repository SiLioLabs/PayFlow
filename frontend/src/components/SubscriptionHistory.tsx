import React, { useState } from "react";
import { ChargeEvent } from "../types";
import { STROOPS_PER_XLM } from "../constants";
import { explorerTxUrl, NETWORK_PASSPHRASE } from "../stellar";
import Spinner from "./Spinner";
import CopyButton from "./CopyButton";
import ChargeReceipt from "./ChargeReceipt";
import { formatDate } from "../utils/format";
import { useSubscriptionHistory } from "../hooks/useSubscriptionHistory";
import { exportToCsv, truncateHash } from "../utils/subscriptionHistory";
import { SubscriptionHistoryFilterPanel } from "./SubscriptionHistoryFilterPanel";
import { SubscriptionHistoryStates } from "./SubscriptionHistoryStates";

interface Props {
  userKey: string;
}

export default function SubscriptionHistory({ userKey }: Props) {
  const {
    loading,
    error,
    refresh,
    loadMore,
    hasMore,
    filters,
    filterError,
    hasActiveFilters,
    displayEvents,
    filteredEvents,
    pageEvents,
    pageStart,
    safePage,
    totalPages,
    hasData,
    handleFilterChange,
    clearFilters,
    setPage,
  } = useSubscriptionHistory(userKey);

  // Receipt modal state: holds the event whose receipt is currently open.
  const [receiptEvent, setReceiptEvent] = useState<ChargeEvent | null>(null);

  if (!hasData) {
    return (
      <SubscriptionHistoryStates
        loading={loading}
        error={error}
        onRetry={refresh}
      />
    );
  }

  return (
    <div className="card">
      {/* Header row: title + export button */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "var(--space-2)",
        }}
      >
        <h3 className="subscription-card__title" style={{ margin: 0 }}>
          Charge History
        </h3>
        <button
          className="btn-secondary"
          onClick={() => exportToCsv(filteredEvents)}
          disabled={filteredEvents.length === 0}
          aria-label="Export charge history as CSV"
          title="Download charge history as a CSV file"
        >
          Export CSV
        </button>
      </div>

      <SubscriptionHistoryFilterPanel
        filters={filters}
        filterError={filterError}
        hasActiveFilters={hasActiveFilters}
        filteredCount={filteredEvents.length}
        totalCount={displayEvents.length}
        onFilterChange={handleFilterChange}
        onClearFilters={clearFilters}
      />

      {/* Stale-while-revalidate: overlay spinner on top of existing list */}
      {loading && hasData && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
            marginBottom: "var(--space-2)",
            opacity: 0.7,
          }}
          aria-live="polite"
          aria-label="Refreshing charge history"
        >
          <Spinner />
          <span style={{ fontSize: "0.8rem" }}>Refreshing…</span>
        </div>
      )}

      {/* Empty state after filtering */}
      {filteredEvents.length === 0 && hasActiveFilters && !filterError && (
        <div
          data-testid="filter-empty-state"
          style={{ padding: "var(--space-4) 0", textAlign: "center" }}
        >
          <p className="no-sub-text">No charges match the current filters.</p>
          <button
            className="btn-secondary"
            onClick={clearFilters}
            style={{ marginTop: "var(--space-2)" }}
          >
            Clear filters
          </button>
        </div>
      )}

      {/* Event list — at most PAGE_SIZE items mounted */}
      {filteredEvents.length > 0 && (
        <div className="charge-history-list" role="list">
          {pageEvents.map((event, index) => (
            <div
              key={`${event.txHash}-${pageStart + index}`}
              className="charge-history-item"
              role="listitem"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-2)",
                padding: "var(--space-3) 0",
                borderBottom:
                  index < pageEvents.length - 1 ? "1px solid var(--color-border)" : "none",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span className="subscription-row__value">{formatDate(event.date)}</span>
                <span className="subscription-row__value" style={{ fontWeight: 600 }}>
                  {`${(Number(event.amount) / STROOPS_PER_XLM).toFixed(2)} XLM`}
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span className="merchant-row__address" style={{ fontSize: "0.875rem" }}>
                  To: {truncateHash(event.merchant)}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1)" }}>
                  <a
                    href={explorerTxUrl(event.txHash, NETWORK_PASSPHRASE)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="merchant-row__address"
                    style={{ fontSize: "0.875rem" }}
                    title={event.txHash}
                  >
                    {truncateHash(event.txHash)}
                  </a>
                  <CopyButton text={event.txHash} />
                  <button
                    className="btn-secondary"
                    style={{ fontSize: "0.75rem", padding: "2px 8px" }}
                    onClick={() => setReceiptEvent(event)}
                    aria-label={`View receipt for charge on ${formatDate(event.date)}`}
                    data-testid={`view-receipt-${pageStart + index}`}
                  >
                    Receipt
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {hasMore && (
        <div style={{ textAlign: "center", padding: "var(--space-4) 0" }}>
          <button onClick={loadMore} className="btn-secondary" disabled={loading}>
            Load more
          </button>
        </div>
      )}

      {/* Pagination controls */}
      {totalPages > 1 && filteredEvents.length > 0 && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: "var(--space-4)",
            gap: "var(--space-2)",
          }}
        >
          <button
            className="btn-secondary"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={safePage <= 1}
            aria-label="Previous page"
          >
            Previous
          </button>

          <span data-testid="history-page-info" style={{ fontSize: "0.875rem" }}>
            Page {safePage} of {totalPages}
          </span>

          <button
            className="btn-secondary"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={safePage >= totalPages}
            aria-label="Next page"
          >
            Next
          </button>
        </div>
      )}

      {/* Receipt modal — shown when the user clicks "Receipt" on a charge row */}
      {receiptEvent && (
        <ChargeReceipt
          event={receiptEvent}
          onClose={() => setReceiptEvent(null)}
          modal={true}
        />
      )}
    </div>
  );
}
