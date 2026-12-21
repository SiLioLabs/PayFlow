import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  filterSubscribers,
  sortSubscribers,
  computeFilterCounts,
  type Subscriber,
  type SubscriberFilter,
  type SubscriberSortKey,
  type SortDirection,
  type FilterCounts,
} from '../utils/merchantSubscriberTable';

export interface UseMerchantSubscriberTableOptions {
  subscribers: Subscriber[];
  pageSize?: number;
  debounceMs?: number;
  onRefund?: (subscriber: Subscriber) => Promise<void> | void;
}

export interface UseMerchantSubscriberTableResult {
  // Filter state
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  debouncedQuery: string;
  activeFilter: SubscriberFilter;
  setActiveFilter: (filter: SubscriberFilter) => void;

  // Sort state
  sortKey: SubscriberSortKey;
  sortDirection: SortDirection;
  toggleSort: (key: SubscriberSortKey) => void;

  // Derived data
  filteredSubscribers: Subscriber[];
  sortedSubscribers: Subscriber[];
  filterCounts: FilterCounts;

  // Virtual list integration
  scrollElementRef: React.RefObject<HTMLDivElement | null>;
  virtualizer: ReturnType<typeof useVirtualizer<HTMLDivElement, Element>>;
  virtualItems: ReturnType<ReturnType<typeof useVirtualizer<HTMLDivElement, Element>>['getVirtualItems']>;
  totalSize: number;

  // Refund state
  refundTarget: Subscriber | null;
  refunding: boolean;
  refunded: boolean;
  refundError: string | null;
  requestRefund: (subscriber: Subscriber) => void;
  confirmRefund: () => Promise<void>;
  cancelRefund: () => void;
  resetRefundState: () => void;
}

export function useMerchantSubscriberTable({
  subscribers,
  pageSize = 10,
  debounceMs = 250,
  onRefund,
}: UseMerchantSubscriberTableOptions): UseMerchantSubscriberTableResult {
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<SubscriberFilter>('all');
  const [sortKey, setSortKey] = useState<SubscriberSortKey>('subscribedAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const [refundTarget, setRefundTarget] = useState<Subscriber | null>(null);
  const [refunding, setRefunding] = useState(false);
  const [refunded, setRefunded] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);

  const scrollElementRef = useRef<HTMLDivElement | null>(null);

  // Debounce the search query.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [searchQuery, debounceMs]);

  const filterCounts = useMemo(
    () => computeFilterCounts(subscribers),
    [subscribers],
  );

  const filteredSubscribers = useMemo(
    () => filterSubscribers(subscribers, debouncedQuery, activeFilter),
    [subscribers, debouncedQuery, activeFilter],
  );

  const sortedSubscribers = useMemo(
    () => sortSubscribers(filteredSubscribers, sortKey, sortDirection),
    [filteredSubscribers, sortKey, sortDirection],
  );

  const toggleSort = useCallback((key: SubscriberSortKey) => {
    setSortKey((prevKey) => {
      if (prevKey === key) {
        setSortDirection((prevDir) => (prevDir === 'asc' ? 'desc' : 'asc'));
        return prevKey;
      }
      setSortDirection('asc');
      return key;
    });
  }, []);

  const virtualizer = useVirtualizer({
    count: sortedSubscribers.length,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: () => pageSize * 8,
    overscan: 5,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  const requestRefund = useCallback((subscriber: Subscriber) => {
    setRefundTarget(subscriber);
    setRefunded(false);
    setRefundError(null);
  }, []);

  const cancelRefund = useCallback(() => {
    setRefundTarget(null);
    setRefunded(false);
    setRefundError(null);
  }, []);

  const resetRefundState = useCallback(() => {
    setRefundTarget(null);
    setRefunding(false);
    setRefunded(false);
    setRefundError(null);
  }, []);

  const confirmRefund = useCallback(async () => {
    if (!refundTarget) {
      return;
    }
    setRefunding(true);
    setRefundError(null);
    try {
      await onRefund?.(refundTarget);
      setRefunded(true);
      setRefundTarget(null);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to process refund';
      setRefundError(message);
    } finally {
      setRefunding(false);
    }
  }, [refundTarget, onRefund]);

  return {
    searchQuery,
    setSearchQuery,
    debouncedQuery,
    activeFilter,
    setActiveFilter,
    sortKey,
    sortDirection,
    toggleSort,
    filteredSubscribers,
    sortedSubscribers,
    filterCounts,
    scrollElementRef,
    virtualizer,
    virtualItems,
    totalSize,
    refundTarget,
    refunding,
    refunded,
    refundError,
    requestRefund,
    confirmRefund,
    cancelRefund,
    resetRefundState,
  };
}

export default useMerchantSubscriberTable;