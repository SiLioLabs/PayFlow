import React, { useState } from "react";
import { ChargeEvent } from "../types";
import { explorerTxUrl, NETWORK_PASSPHRASE } from "../stellar";
import Spinner from "./Spinner";
import CopyButton from "./CopyButton";
import ChargeReceipt from "./ChargeReceipt";
import { formatAmount, formatDate, parseAmount, readTokenDecimals } from "../utils/format";
import { formatDate } from "../utils/format";
import { useVirtualList } from "../hooks/useVirtualList";
import { useSubscriptionHistory } from "../hooks/useSubscriptionHistory";
import { exportToCsv, truncateHash } from "../utils/subscriptionHistory";
import { SubscriptionHistoryFilterPanel } from "./SubscriptionHistoryFilterPanel";
import { SubscriptionHistoryStates } from "./SubscriptionHistoryStates";
import { useI18n } from "../i18n";

interface Props {
  userKey: string;
  /** The subscriber's on-chain label (#1622), shown in the header and CSV export. */
  label?: string | null;
}

/** Number of charge events shown per page. */
const PAGE_SIZE = 20;

/** Fixed row height (px) used by the virtual list. */
const ROW_HEIGHT = 96;

/** Height (px) of the scrollable virtual list viewport. */
const LIST_HEIGHT = 480;

function truncateHash(hash: string): string {
  if (hash.length <= 12) return hash;
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

// ─── CSV export helper ────────────────────────────────────────────────────────

/** Wrap a cell value in double-quotes and escape any internal quotes. */
function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * Build a CSV string from charge events and trigger a browser download.
 * Columns: Date, Amount (XLM), TX Hash, Merchant, Label
 */
function exportToCsv(events: ChargeEvent[], label?: string | null): void {
  const header = ["Date", "Amount (XLM)", "TX Hash", "Merchant", "Label"].map(csvCell).join(",");

  const rows = events.map((event) => {
    const date = event.date.toISOString().slice(0, 10); // YYYY-MM-DD, locale-independent
    const xlm = (Number(event.amount) / STROOPS_PER_XLM).toFixed(7);
    return [date, xlm, event.txHash, event.merchant, label ?? ""].map(csvCell).join(",");
function exportToCsv(events: ChargeEvent[], decimals: number): void {
  const header = ["Date", "Amount (XLM)", "TX Hash", "Merchant"].map(csvCell).join(",");
function exportToCsv(events: ChargeEvent[], headers: string[]): void {
  const header = headers.map(csvCell).join(",");

  const rows = events.map((event) => {
    const date = event.date.toISOString().slice(0, 10); // YYYY-MM-DD, locale-independent
    const xlm = formatAmount(BigInt(event.amount), decimals);
    return [date, xlm, event.txHash, event.merchant].map(csvCell).join(",");
  });

  const csv = [header, ...rows].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `payflow-charge-history-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();

  // Clean up the object URL after the download is triggered
  URL.revokeObjectURL(url);
}

// ─── Filter state ─────────────────────────────────────────────────────────────

interface FilterState {
  startDate: string; // ISO date string "YYYY-MM-DD" or ""
  endDate: string;
  minXlm: string;
  maxXlm: string;
}

const EMPTY_FILTERS: FilterState = {
  startDate: "",
  endDate: "",
  minXlm: "",
  maxXlm: "",
};

function hasActiveFilters(f: FilterState): boolean {
  return !!(f.startDate || f.endDate || f.minXlm || f.maxXlm);
}

/**
 * Validates the filter combination and returns a user-facing error string
 * or null if everything is fine.
 */
function validateFilters(f: FilterState, decimals: number): string | null {
function validateFilters(
  f: FilterState,
  t: (key: string) => string
): string | null {
  if (f.startDate && f.endDate && f.startDate > f.endDate) {
    return t("cards.history.errorDateRange");
  }
  const min = f.minXlm !== "" ? parseAmount(f.minXlm, decimals) : null;
  const max = f.maxXlm !== "" ? parseAmount(f.maxXlm, decimals) : null;
  if (min !== null && max !== null && min > max) {
    return "Min amount must be less than or equal to max amount.";
  const min = parseFloat(f.minXlm);
  const max = parseFloat(f.maxXlm);
  if (f.minXlm && f.maxXlm && !isNaN(min) && !isNaN(max) && min > max) {
    return t("cards.history.errorAmountRange");
  }
  return null;
}

/**
 * Apply filter criteria to a sorted event array.
 * Amount filter values are token units that we convert to base units for comparison.
 */
function applyFilters(events: ChargeEvent[], f: FilterState, decimals: number): ChargeEvent[] {
  const minBase = f.minXlm !== "" ? parseAmount(f.minXlm, decimals) : null;
  const maxBase = f.maxXlm !== "" ? parseAmount(f.maxXlm, decimals) : null;

  // Convert date strings to midnight UTC timestamps for comparison
  const startTs = f.startDate ? new Date(f.startDate + "T00:00:00").getTime() : null;
  const endTs = f.endDate ? new Date(f.endDate + "T23:59:59.999").getTime() : null;

  return events.filter((event) => {
    const ts = event.date.getTime();
    if (startTs !== null && ts < startTs) return false;
    if (endTs !== null && ts > endTs) return false;

    const amount = BigInt(event.amount);
    if (minBase !== null && amount < minBase) return false;
    if (maxBase !== null && amount > maxBase) return false;

    return true;
  });
}

// ─────────────────────────────────────────────────────────────────────────────

export default function SubscriptionHistory({ userKey, label }: Props) {
export default function SubscriptionHistory({ userKey }: Props) {
  const { t } = useI18n();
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
  // Filter state — persists while component is mounted.
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);

  // Token decimals are read once and reused for all amount parsing/formatting.
  const decimals = useMemo(() => readTokenDecimals(), []);

  const filterError = validateFilters(filters, decimals);
  const filterError = validateFilters(filters, t);

  // Memoize the sorted event array — re-sorts only when the raw array reference changes.
  const allEvents = useMemo<ChargeEvent[]>(() => {
    const transformed = contractEvents
      .map((event) => {
        let merchant = "";
        let amount = "0";
        let timestamp = 0;

        try {
          const val = event.data as any;
          if (val?._value?.merchant) merchant = val._value.merchant.toString();
          if (val?._value?.amount) amount = val._value.amount.toString();
          if (val?._value?.charged_at) timestamp = Number(val._value.charged_at);

          // Fallback to event timestamp if charged_at is not available
          if (timestamp === 0 && event.timestamp) {
            timestamp = Math.floor(new Date(event.timestamp).getTime() / 1000);
          }
        } catch (e) {
          console.warn("Charge event parsing failed:", e);
        }

        return {
          date: new Date(timestamp * 1000),
          amount,
          txHash: event.txHash,
          merchant,
        };
      })
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    // Update stale-while-revalidate cache when we have fresh data.
    if (transformed.length > 0) {
      cachedEventsRef.current = transformed;
    }

    return transformed;
  }, [contractEvents]);

  // During a background refresh, show stale data from the ref.
  const displayEvents = allEvents.length > 0 ? allEvents : cachedEventsRef.current;

  // Apply filters (only when there are no validation errors)
  const filteredEvents = useMemo<ChargeEvent[]>(() => {
    if (filterError || !hasActiveFilters(filters)) return displayEvents;
    return applyFilters(displayEvents, filters, decimals);
  }, [displayEvents, filters, filterError, decimals]);

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));

  // Keep page in bounds when data or filters change.
  const safePage = Math.min(page, totalPages);

  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageEnd = pageStart + PAGE_SIZE;
  const pageEvents = filteredEvents.slice(pageStart, pageEnd);

  // Virtualise the current page of rows so only visible items are mounted.
  const { containerRef, totalHeight, visibleItems, scrollToIndex } = useVirtualList({
    itemCount: pageEvents.length,
    itemHeight: ROW_HEIGHT,
    containerHeight: LIST_HEIGHT,
  });

  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);

  function handleListKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null;
    const rowEl = target?.closest?.("[data-virtual-row]") as HTMLElement | null;
    if (!rowEl) return;

    const currentIndex = Number(rowEl.dataset.virtualRow);
    if (Number.isNaN(currentIndex)) return;

    let nextIndex: number | null = null;
    switch (e.key) {
      case "ArrowDown":
        nextIndex = Math.min(pageEvents.length - 1, currentIndex + 1);
        break;
      case "ArrowUp":
        nextIndex = Math.max(0, currentIndex - 1);
        break;
      case "PageDown":
        nextIndex = Math.min(pageEvents.length - 1, currentIndex + PAGE_SIZE);
        break;
      case "PageUp":
        nextIndex = Math.max(0, currentIndex - PAGE_SIZE);
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = pageEvents.length - 1;
        break;
      default:
        return;
    }

    e.preventDefault();
    scrollToIndex(nextIndex);
    // Focus the row after the scroll has been applied so it is mounted.
    requestAnimationFrame(() => {
      rowRefs.current[nextIndex as number]?.focus();
    });
  }

  // Loading state: only show full skeleton when we have no data at all.
  const hasData = displayEvents.length > 0;

  function handleFilterChange(key: keyof FilterState, value: string) {
    setPage(1); // reset to page 1 on any filter change
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  function clearFilters() {
    setPage(1);
    setFilters(EMPTY_FILTERS);
  }

  if (!hasData && loading) {
    return (
      <div className="card" aria-busy="true">
        <h3 className="subscription-card__title" style={{ marginBottom: "var(--space-4)" }}>
          {t("cards.history.title")}
        </h3>
        <p className="sr-only">{t("cards.history.loading")}</p>
        <div className="charge-history-list" role="list">
          <ChargeHistorySkeleton />
          <ChargeHistorySkeleton />
          <ChargeHistorySkeleton />
        </div>
      </div>
    );
  }

  if (!hasData && error) {
    return (
      <div className="card" role="alert" aria-live="assertive">
        <h3 className="subscription-card__title">{t("cards.history.title")}</h3>
        <div className="error-state" style={{ padding: "var(--space-4) 0" }}>
          <p style={{ color: "var(--color-danger)", marginBottom: "var(--space-3)" }}>
            {t("cards.history.loadError")}
          </p>
          <button onClick={refresh} className="btn-primary">
            {t("cards.history.retry")}
          </button>
        </div>
      </div>
    );
  }

  if (!hasData) {
    return (
      <div className="card">
        <h3 className="subscription-card__title">{t("cards.history.title")}</h3>
        <p className="no-sub-text" style={{ padding: "var(--space-4) 0" }}>
          {t("cards.history.empty")}
        </p>
      </div>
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
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
          <h3 className="subscription-card__title" style={{ margin: 0 }}>
            Charge History
          </h3>
          {label && (
            <span
              className="subscription-card__label"
              data-testid="history-label"
              style={{ marginTop: 0 }}
            >
              {label}
            </span>
          )}
        </div>
        <button
          className="btn-secondary"
          onClick={() => exportToCsv(filteredEvents, label)}
        <h3 className="subscription-card__title" style={{ margin: 0 }}>
          {t("cards.history.title")}
        </h3>
        <button
          className="btn-secondary"
          onClick={() => exportToCsv(filteredEvents, decimals)}
          onClick={() =>
            exportToCsv(filteredEvents, [
              t("cards.history.csvDate"),
              t("cards.history.csvAmount"),
              t("cards.history.csvTxHash"),
              t("cards.history.csvMerchant"),
            ])
          }
          disabled={filteredEvents.length === 0}
          aria-label={t("cards.history.exportAria")}
          title={t("cards.history.exportTitle")}
        >
          {t("cards.history.exportCsv")}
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
      {/* ── Filter panel ───────────────────────────────────────────────────── */}
      <div
        className="history-filters"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--space-2)",
          padding: "var(--space-3)",
          marginBottom: "var(--space-3)",
          background: "var(--color-bg-secondary)",
          borderRadius: "var(--radius-md, 8px)",
          border: "1px solid var(--color-border)",
        }}
        aria-label={t("cards.history.filterAria")}
      >
        {/* Date range */}
        <div
          style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "center" }}
        >
          <label style={{ fontSize: "0.8rem", fontWeight: 500 }}>
            {t("cards.history.from")}
            <input
              type="date"
              data-testid="filter-start-date"
              value={filters.startDate}
              onChange={(e) => handleFilterChange("startDate", e.target.value)}
              style={{
                marginLeft: "var(--space-1)",
                padding: "2px 6px",
                borderRadius: "4px",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-primary)",
                color: "var(--color-text)",
                fontSize: "0.8rem",
              }}
              aria-label={t("cards.history.filterStartDateAria")}
            />
          </label>
          <label style={{ fontSize: "0.8rem", fontWeight: 500 }}>
            {t("cards.history.to")}
            <input
              type="date"
              data-testid="filter-end-date"
              value={filters.endDate}
              onChange={(e) => handleFilterChange("endDate", e.target.value)}
              style={{
                marginLeft: "var(--space-1)",
                padding: "2px 6px",
                borderRadius: "4px",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-primary)",
                color: "var(--color-text)",
                fontSize: "0.8rem",
              }}
              aria-label={t("cards.history.filterEndDateAria")}
            />
          </label>
        </div>

        {/* Amount range */}
        <div
          style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "center" }}
        >
          <label style={{ fontSize: "0.8rem", fontWeight: 500 }}>
            {t("cards.history.minXlm")}
            <input
              type="number"
              data-testid="filter-min-xlm"
              min="0"
              step="0.01"
              placeholder="0"
              value={filters.minXlm}
              onChange={(e) => handleFilterChange("minXlm", e.target.value)}
              style={{
                marginLeft: "var(--space-1)",
                width: "80px",
                padding: "2px 6px",
                borderRadius: "4px",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-primary)",
                color: "var(--color-text)",
                fontSize: "0.8rem",
              }}
              aria-label={t("cards.history.filterMinAria")}
            />
          </label>
          <label style={{ fontSize: "0.8rem", fontWeight: 500 }}>
            {t("cards.history.maxXlm")}
            <input
              type="number"
              data-testid="filter-max-xlm"
              min="0"
              step="0.01"
              placeholder="∞"
              value={filters.maxXlm}
              onChange={(e) => handleFilterChange("maxXlm", e.target.value)}
              style={{
                marginLeft: "var(--space-1)",
                width: "80px",
                padding: "2px 6px",
                borderRadius: "4px",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-primary)",
                color: "var(--color-text)",
                fontSize: "0.8rem",
              }}
              aria-label={t("cards.history.filterMaxAria")}
            />
          </label>
        </div>

        {/* Clear filters button */}
        {hasActiveFilters(filters) && (
          <button
            className="btn-secondary"
            data-testid="clear-filters"
            onClick={clearFilters}
            style={{ fontSize: "0.8rem", padding: "4px 10px" }}
          >
            {t("cards.history.clearFilters")}
          </button>
        )}
      </div>

      {/* Validation error */}
      {filterError && (
        <p
          role="alert"
          data-testid="filter-error"
          style={{
            color: "var(--color-danger)",
            fontSize: "0.85rem",
            marginBottom: "var(--space-2)",
          }}
        >
          {filterError}
        </p>
      )}

      {/* Results count */}
      {hasActiveFilters(filters) && !filterError && (
        <p
          data-testid="filter-results-count"
          style={{
            fontSize: "0.8rem",
            color: "var(--color-text-muted, var(--color-text))",
            marginBottom: "var(--space-2)",
            opacity: 0.75,
          }}
          aria-live="polite"
        >
          {t("cards.history.showingCount")
            .replace("{filtered}", String(filteredEvents.length))
            .replace("{total}", String(displayEvents.length))
            .replace("{plural}", displayEvents.length !== 1 ? "s" : "")}
        </p>
      )}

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
          aria-label={t("cards.history.refreshingAria")}
        >
          <Spinner />
          <span style={{ fontSize: "0.8rem" }}>{t("cards.history.refreshing")}</span>
        </div>
      )}

      {/* Empty state after filtering */}
      {filteredEvents.length === 0 && hasActiveFilters && !filterError && (
        <div
          data-testid="filter-empty-state"
          style={{ padding: "var(--space-4) 0", textAlign: "center" }}
        >
          <p className="no-sub-text">{t("cards.history.filterEmpty")}</p>
          <button
            className="btn-secondary"
            onClick={clearFilters}
            style={{ marginTop: "var(--space-2)" }}
          >
            {t("cards.history.clearFilters")}
          </button>
        </div>
      )}

      {/* Event list — virtualised so only visible rows are mounted */}
      {filteredEvents.length > 0 && (
        <div
          ref={containerRef}
          className="charge-history-list"
          role="list"
          aria-rowcount={filteredEvents.length}
          aria-label="Charge history"
          tabIndex={-1}
          onKeyDown={handleListKeyDown}
          style={{
            position: "relative",
            height: LIST_HEIGHT,
            overflowY: "auto",
          }}
        >
          <div style={{ position: "relative", height: totalHeight }}>
            {visibleItems.map(({ index, offsetY }) => {
              const event = pageEvents[index];
              if (!event) return null;
              return (
                <div
                  key={`${event.txHash}-${pageStart + index}`}
                  ref={(el) => {
                    rowRefs.current[index] = el;
                  }}
                  data-virtual-row={index}
                  className="charge-history-item"
                  role="listitem"
                  tabIndex={0}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    height: ROW_HEIGHT,
                    transform: `translateY(${offsetY}px)`,
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-2)",
                    padding: "var(--space-3) 0",
                    boxSizing: "border-box",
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
                  {`${formatAmount(BigInt(event.amount), decimals)} XLM`}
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
                  {t("cards.history.toMerchant").replace("{merchant}", truncateHash(event.merchant))}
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
                    aria-label={t("cards.history.receiptAria").replace(
                      "{date}",
                      formatDate(event.date)
                    )}
                    data-testid={`view-receipt-${pageStart + index}`}
                  >
                    {t("cards.history.receipt")}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {hasMore && (
        <div style={{ textAlign: "center", padding: "var(--space-4) 0" }}>
          <button onClick={loadMore} className="btn-secondary" disabled={loading}>
            {t("cards.history.loadMore")}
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
            aria-label={t("cards.history.previousAria")}
          >
            {t("cards.history.previous")}
          </button>

          <span data-testid="history-page-info" style={{ fontSize: "0.875rem" }}>
            {t("cards.history.pageInfo")
              .replace("{page}", String(safePage))
              .replace("{total}", String(totalPages))}
          </span>

          <button
            className="btn-secondary"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={safePage >= totalPages}
            aria-label={t("cards.history.nextAria")}
          >
            {t("cards.history.next")}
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
