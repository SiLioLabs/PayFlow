import { useCallback, useMemo, useState } from 'react';
import { useContractEvents } from './useContractEvents';
import {
  DEFAULT_FILTERS,
  DEFAULT_PAGE_SIZE,
  SubscriptionHistoryFilters,
  filterSubscriptionEvents,
  getFilterError,
  paginateEvents,
  hasSubscriptionData,
} from '../utils/subscriptionHistory';

export interface UseSubscriptionHistoryOptions {
  contractId?: string;
  pageSize?: number;
}

export function useSubscriptionHistory(options: UseSubscriptionHistoryOptions = {}) {
  const { contractId, pageSize = DEFAULT_PAGE_SIZE } = options;

  const [filters, setFilters] = useState<SubscriptionHistoryFilters>(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);

  const { events, loading, error, refresh } = useContractEvents(contractId);

  const filteredEvents = useMemo(
    () => filterSubscriptionEvents(events, filters),
    [events, filters]
  );

  const filterError = useMemo(
    () => getFilterError(filters),
    [filters]
  );

  const { pageEvents, totalPages } = useMemo(
    () => paginateEvents(filteredEvents, page, pageSize),
    [filteredEvents, page, pageSize]
  );

  const displayEvents = pageEvents;

  const hasData = useMemo(
    () => hasSubscriptionData(events),
    [events]
  );

  const handleFilterChange = useCallback(
    (next: Partial<SubscriptionHistoryFilters>) => {
      setFilters((prev) => ({ ...prev, ...next }));
      setPage(1);
    },
    []
  );

  const clearFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setPage(1);
  }, []);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      setPage((prev) => {
        const clamped = Math.max(1, Math.min(nextPage, Math.max(1, totalPages)));
        return clamped === prev ? prev : clamped;
      });
    },
    [totalPages]
  );

  const handleNextPage = useCallback(() => {
    setPage((prev) => Math.min(prev + 1, Math.max(1, totalPages)));
  }, [totalPages]);

  const handlePrevPage = useCallback(() => {
    setPage((prev) => Math.max(1, prev - 1));
  }, []);

  const handleRefresh = useCallback(() => {
    refresh();
  }, [refresh]);

  return {
    events,
    filters,
    page,
    totalPages,
    filteredEvents,
    filterError,
    pageEvents,
    displayEvents,
    hasData,
    loading,
    error,
    handleFilterChange,
    clearFilters,
    handlePageChange,
    handleNextPage,
    handlePrevPage,
    refresh: handleRefresh,
  };
}

export default useSubscriptionHistory;