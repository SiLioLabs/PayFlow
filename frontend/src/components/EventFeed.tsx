/**
 * EventFeed — real-time contract event stream.
 *
 * Uses the useContractEvents hook to poll for on-chain events and displays
 * them as a live, scrollable feed. Supports multiple event types, polling
 * refresh, and manual "Load more" pagination.
 *
 * Intended for embedding in the subscriber Dashboard and MerchantDashboard.
 */
import React, { useCallback, useEffect, useRef } from "react";
import { useContractEvents, contractEventKey } from "../hooks/useContractEvents";
import { useVirtualList } from "../hooks/useVirtualList";
import type { ContractEvent } from "../stellar";
import { explorerTxUrl } from "../stellar";
import { formatDateTime } from "../utils/format";

// Human-readable labels for known event names.
const EVENT_LABELS: Record<string, string> = {
  subscribed: "Subscribed",
  charged: "Charged",
  cancelled: "Cancelled",
  paused: "Paused",
  resumed: "Resumed",
  upgrade: "Upgraded",
  upgrade_proposed: "Upgrade Proposed",
  admin_transferred: "Admin Transferred",
  pay_per_use: "Pay-per-use",
  daily_limit_set: "Daily Limit Set",
  daily_limit_removed: "Daily Limit Removed",
  merchant_withdrawal: "Merchant Withdrawal",
  fee_set: "Fee Set",
  fee_cleared: "Fee Cleared",
  batch_charge_complete: "Batch Charge Complete",
};

// Badge colours keyed by event name.
function eventBadgeClass(eventName: string): string {
  switch (eventName) {
    case "subscribed":
    case "resumed":
      return "badge-active";
    case "cancelled":
    case "paused":
      return "badge-inactive";
    case "charged":
    case "pay_per_use":
    case "merchant_withdrawal":
      return "badge-charged";
    case "upgrade":
    case "upgrade_proposed":
    case "admin_transferred":
      return "badge-warning";
    default:
      return "badge-skipped";
  }
}

function formatTimestamp(iso: string): string {
  try {
    return formatDateTime(new Date(iso));
  } catch {
    return iso;
  }
}

function shortHash(hash: string): string {
  if (!hash || hash.length < 10) return hash;
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

// Fixed row height (px) used by the virtual list. Rows are rendered with a
// fixed height so the virtualiser can compute offsets without measuring.
const EVENT_ROW_HEIGHT = 84;
const EVENT_LIST_HEIGHT = 480;

interface EventRowProps {
  event: ContractEvent;
  rowIndex: number;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>, index: number) => void;
}

function EventRow({ event, rowIndex, onKeyDown }: EventRowProps) {
  const label = EVENT_LABELS[event.eventName] ?? event.eventName;
  const badgeClass = eventBadgeClass(event.eventName);
  const txUrl = event.txHash ? explorerTxUrl(event.txHash) : null;

  return (
    <div
      className="event-feed__row"
      role="listitem"
      tabIndex={0}
      data-row-index={rowIndex}
      style={{ height: EVENT_ROW_HEIGHT }}
      onKeyDown={onKeyDown ? (e) => onKeyDown(e, rowIndex) : undefined}
    >
      <div className="event-feed__row-header">
        <span className={`badge ${badgeClass}`}>{label}</span>
        <span className="event-feed__timestamp text-xs text-muted">
          {formatTimestamp(event.timestamp)}
        </span>
      </div>
      <div className="event-feed__row-meta">
        {event.address && (
          <span className="event-feed__address text-mono text-xs text-muted">
            {event.address.length > 20
              ? `${event.address.slice(0, 8)}…${event.address.slice(-6)}`
              : event.address}
          </span>
        )}
        {txUrl && (
          <a
            href={txUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="event-feed__tx-link text-xs"
            title={event.txHash}
          >
            {shortHash(event.txHash)}↗
          </a>
        )}
        <span className="event-feed__ledger text-xs text-subtle">Ledger {event.ledger}</span>
      </div>
    </div>
  );
}

interface EventFeedProps {
  /** Filter events to this address (user or merchant pubkey). */
  address?: string;
  /** Maximum number of events to show at once. Defaults to 50. */
  maxEvents?: number;
  /** If provided, only show events matching this name. */
  eventName?: string;
  /** Optional heading override. */
  title?: string;
}

export default function EventFeed({
  address,
  maxEvents = 50,
  eventName = "charged",
  title = "Live Event Feed",
}: EventFeedProps) {
  const { events, loading, error, refresh, loadMore, hasMore } = useContractEvents(
    eventName,
    address,
    maxEvents
  );

  const handleRefresh = useCallback(() => {
    refresh();
  }, [refresh]);

  const listRef = useRef<HTMLDivElement | null>(null);

  const { visibleItems, totalHeight, offsetY, scrollToIndex } = useVirtualList({
    itemCount: events.length,
    itemHeight: EVENT_ROW_HEIGHT,
    containerHeight: EVENT_LIST_HEIGHT,
    overscan: 5,
  });

  // Keep the virtualiser in sync with the scroll container.
  const handleScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    // useVirtualList reads scroll position from the container it is given;
    // if the hook exposes a scroll handler we call it, otherwise the hook
    // tracks the container via its own ref/scroll listener.
    const maybeScroll = (scrollToIndex as unknown as { onScroll?: () => void })?.onScroll;
    if (typeof maybeScroll === "function") maybeScroll();
  }, [scrollToIndex]);

  const focusRow = useCallback(
    (index: number) => {
      const el = listRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(events.length - 1, index));
      scrollToIndex(clamped);
      // Wait for the virtualiser to render the target row, then focus it.
      requestAnimationFrame(() => {
        const row = el.querySelector<HTMLElement>(`[data-row-index="${clamped}"]`);
        row?.focus();
      });
    },
    [events.length, scrollToIndex]
  );

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>, index: number) => {
      const pageSize = Math.max(1, Math.floor(EVENT_LIST_HEIGHT / EVENT_ROW_HEIGHT));
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          focusRow(index + 1);
          break;
        case "ArrowUp":
          e.preventDefault();
          focusRow(index - 1);
          break;
        case "PageDown":
          e.preventDefault();
          focusRow(index + pageSize);
          break;
        case "PageUp":
          e.preventDefault();
          focusRow(index - pageSize);
          break;
        case "Home":
          e.preventDefault();
          focusRow(0);
          break;
        case "End":
          e.preventDefault();
          focusRow(events.length - 1);
          break;
        default:
          break;
      }
    },
    [events.length, focusRow]
  );

  // Reset scroll position when the event list is cleared.
  useEffect(() => {
    if (events.length === 0 && listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [events.length]);

  return (
    <div className="event-feed card">
      <div className="event-feed__header">
        <div>
          <h3 className="text-lg font-semibold">{title}</h3>
          <p className="text-xs text-muted">
            Polling live — {events.length} event{events.length !== 1 ? "s" : ""} loaded
          </p>
        </div>
        <button
          className="btn-secondary"
          onClick={handleRefresh}
          disabled={loading}
          aria-label="Refresh events"
          type="button"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {error && (
        <p
          className="event-feed__error text-sm"
          style={{ color: "var(--color-danger)" }}
          role="alert"
        >
          {error}
        </p>
      )}

      {!loading && events.length === 0 && !error && (
        <p className="text-muted text-sm event-feed__empty">
          No events found yet. Activity will appear here as it happens on-chain.
        </p>
      )}

      {events.length > 0 && (
        <div
          ref={listRef}
          className="event-feed__list"
          role="list"
          aria-label="Contract events"
          aria-rowcount={events.length}
          style={{ height: EVENT_LIST_HEIGHT, overflowY: "auto", position: "relative" }}
          onScroll={handleScroll}
        >
          <div style={{ height: totalHeight, position: "relative" }}>
            <div style={{ transform: `translateY(${offsetY}px)` }}>
              {visibleItems.map(({ index, item }) => (
                <EventRow
                  // Keyed by event identity, not by list position. `events` is
                  // already de-duplicated by this key, so it is guaranteed unique,
                  // and a new event arriving no longer re-keys (and remounts) every
                  // row after it.
                  key={contractEventKey(item)}
                  event={item}
                  rowIndex={index}
                  onKeyDown={handleRowKeyDown}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {hasMore && (
        <div className="event-feed__load-more">
          <button
            className="btn-secondary w-full"
            onClick={loadMore}
            disabled={loading}
            type="button"
          >
            {loading ? "Loading…" : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
}
