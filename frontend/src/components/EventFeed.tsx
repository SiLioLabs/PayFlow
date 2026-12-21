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
import { useI18n } from "../i18n";

// Event names whose human-readable labels come from the i18n catalog.
const KNOWN_EVENT_NAMES = [
  "subscribed",
  "charged",
  "cancelled",
  "paused",
  "resumed",
  "upgrade",
  "upgrade_proposed",
  "admin_transferred",
  "pay_per_use",
  "daily_limit_set",
  "daily_limit_removed",
  "merchant_withdrawal",
  "fee_set",
  "fee_cleared",
  "batch_charge_complete",
] as const;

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
function EventRow({ event }: EventRowProps) {
  const { t } = useI18n();
  const label = (KNOWN_EVENT_NAMES as readonly string[]).includes(event.eventName)
    ? t(`events.labels.${event.eventName}`)
    : event.eventName;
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
        <span className="event-feed__ledger text-xs text-subtle">
          {t("events.ledger", { ledger: event.ledger })}
        </span>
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
  title,
}: EventFeedProps) {
  const { t } = useI18n();
  const { events, loading, error, refresh, loadMore, hasMore } = useContractEvents(
    eventName,
    address,
    maxEvents
  );
  const heading = title ?? t("events.title");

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
          <h3 className="text-lg font-semibold">{heading}</h3>
          <p className="text-xs text-muted">
            {t("events.pollingStatus", { count: events.length })}
          </p>
        </div>
        <button
          className="btn-secondary"
          onClick={handleRefresh}
          disabled={loading}
          aria-label={t("events.refreshAria")}
          type="button"
        >
          {loading ? t("events.loading") : t("events.refresh")}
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
          {t("events.empty")}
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
        <div className="event-feed__list" role="list" aria-label={t("events.listAria")}>
          {events.map((event) => (
            <EventRow
              // Keyed by event identity, not by list position. `events` is
              // already de-duplicated by this key, so it is guaranteed unique,
              // and a new event arriving no longer re-keys (and remounts) every
              // row after it.
              key={contractEventKey(event)}
              event={event}
            />
          ))}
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
            {loading ? t("events.loading") : t("events.loadMore")}
          </button>
        </div>
      )}
    </div>
  );
}
