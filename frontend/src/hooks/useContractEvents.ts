import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { fetchEvents, type ContractEvent } from "../stellar";
import { PollingManager } from "../services/PollingManager";

interface UseContractEventsResult {
  events: ContractEvent[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
  loadMore: () => Promise<void>;
  hasMore: boolean;
}

/**
 * Stable identity for a contract event, independent of which source it arrived
 * from (a poll tick or a paginated page).
 *
 * This single key drives both the de-duplication of the merged window and the
 * React list key in `EventFeed`. Because the visible list is de-duplicated by
 * this key, a duplicate can never reach the DOM as a colliding React key.
 *
 * @param event - The contract event to derive an identity key for.
 * @returns A stable string key of the form `<txHash|ledger>-<eventName>-<timestamp>`.
 * @remarks Pure function with no side effects.
 * @example
 * ```ts
 * const key = contractEventKey({
 *   txHash: "abc123",
 *   ledger: 42,
 *   eventName: "transfer",
 *   timestamp: 1700000000,
 * });
 * // => "abc123-transfer-1700000000"
 * ```
 */
export function contractEventKey(event: ContractEvent): string {
  return `${event.txHash || event.ledger}-${event.eventName}-${event.timestamp}`;
}

/**
 * useContractEvents - Fetches and paginates contract events.
 * Uses centralized PollingManager to manage and de-duplicate active event polling.
 *
 * The subscription and the fetch window are deliberately decoupled:
 *
 *   - The effect below is keyed on the *stream identity* (`eventName`,
 *     `address`) only, so it binds the PollingManager listener exactly once per
 *     stream. Neither paging nor a `maxEvents` change rebinds it.
 *   - Paginating only appends to `moreEvents`; the visible window is derived
 *     from `polledEvents` + `moreEvents` during render.
 *
 * Previously `moreEvents` and `maxEvents` were effect dependencies, so every
 * page the user loaded tore down and re-created the listener. A rebind replays
 * the manager's current state and can drop events that arrived during the gap,
 * which surfaced as duplicated or missing rows at page boundaries.
 *
 * @param eventName - Name of the contract event stream to subscribe to.
 * @param address - Optional contract address to scope the stream to.
 * @param maxEvents - Maximum number of events in the visible window (default: 50).
 * @returns An object containing:
 *   - `events`: de-duplicated, newest-first window of contract events.
 *   - `loading`: `true` while the initial poll or a page load is in flight.
 *   - `error`: error message from the last poll or page load, or `null`.
 *   - `refresh`: callback that retries the polling stream via `PollingManager`.
 *   - `loadMore`: async callback that fetches the next page of older events.
 *   - `hasMore`: `true` when a next cursor is available for pagination.
 * @remarks
 * Side effects: subscribes to `PollingManager` for the given stream (and
 * unsubscribes on unmount or when `eventName`/`address` change), and performs
 * network requests via `fetchEvents` when `loadMore` is invoked. State is
 * updated asynchronously from poll ticks and pagination results.
 * @example
 * ```tsx
 * function EventFeed({ address }: { address: string }) {
 *   const { events, loading, error, refresh, loadMore, hasMore } =
 *     useContractEvents("transfer", address, 25);
 *
 *   if (loading && events.length === 0) return <Spinner />;
 *   if (error) return <ErrorBanner message={error} onRetry={refresh} />;
 *
 *   return (
 *     <>
 *       <ul>{events.map((e) => <li key={contractEventKey(e)}>{e.eventName}</li>)}</ul>
 *       {hasMore && <button onClick={loadMore}>Load more</button>}
 *     </>
 *   );
 * }
 * ```
 */
export function useContractEvents(
  eventName: string,
  address?: string,
  maxEvents: number = 50
): UseContractEventsResult {
  // Latest snapshot delivered by the polling subscription.
  const [polledEvents, setPolledEvents] = useState<ContractEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  // Events fetched by explicit pagination, oldest last. Kept out of the
  // subscription effect's dependencies on purpose.
  const [moreEvents, setMoreEvents] = useState<ContractEvent[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  const cursorRef = useRef<string | undefined>(undefined);
  // Once a page has been fetched this hook owns the cursor, so a later poll
  // tick must not rewind it to the manager's position.
  const hasPaginatedRef = useRef(false);
  // Mirrors `loadingMore` for the synchronous re-entrancy guard: two calls in
  // the same tick both see the pre-update state value.
  const loadingMoreRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    // A new stream is a new world: drop the previous stream's window and
    // re-prime the cursor from this stream's own poll ticks.
    setPolledEvents([]);
    setMoreEvents([]);
    setError(null);
    setHasMore(false);
    setLoadingMore(false);
    loadingMoreRef.current = false;
    cursorRef.current = undefined;
    hasPaginatedRef.current = false;
    mountedRef.current = true;

    const unsubscribe = PollingManager.subscribe(eventName, address, (state) => {
      // A tick can already be in flight when the listener is torn down.
      if (!mountedRef.current) return;

      setLoading(!!state.loading);
      setError(state.error ?? null);
      setPolledEvents(Array.isArray(state.events) ? state.events : []);

      if (!hasPaginatedRef.current) {
        cursorRef.current = state.nextCursor;
        setHasMore(!!state.nextCursor);
      }
    });

    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, [eventName, address]);

  /**
   * Merged view window: polled events first (newest), then paginated history.
   * De-duplicated by event identity so a page that overlaps the poll's window
   * at the page boundary cannot produce a duplicate.
   */
  const events = useMemo(() => {
    const seen = new Set<string>();
    const merged: ContractEvent[] = [];

    for (const event of [...polledEvents, ...moreEvents]) {
      const key = contractEventKey(event);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(event);
    }

    return merged.length > maxEvents ? merged.slice(0, maxEvents) : merged;
  }, [polledEvents, moreEvents, maxEvents]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || !cursorRef.current) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);

    try {
      const result = await fetchEvents(eventName, address, cursorRef.current);
      if (!mountedRef.current) return;

      hasPaginatedRef.current = true;
      cursorRef.current = result.nextCursor;
      setHasMore(!!result.nextCursor);
      setMoreEvents((prev) => [...prev, ...result.events].slice(-maxEvents));
    } catch (e) {
      if (mountedRef.current) {
        setError(e instanceof Error ? e.message : "Failed to load more events");
      }
    } finally {
      loadingMoreRef.current = false;
      if (mountedRef.current) setLoadingMore(false);
    }
  }, [eventName, address, maxEvents, hasMore]);

  const refresh = useCallback(() => {
    PollingManager.retry(eventName, address);
  }, [eventName, address]);

  return {
    events,
    loading: loading || loadingMore,
    error,
    refresh,
    loadMore,
    hasMore,
  };
}
