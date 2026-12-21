import React from 'react';
import { SubscriptionCharge } from '../types';

export interface DateRangeFilterProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
}

export const DateRangeFilter: React.FC<DateRangeFilterProps> = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
}) => (
  <div className="filter-group" data-testid="date-range-filter">
    <label htmlFor="start-date">Start Date</label>
    <input
      id="start-date"
      type="date"
      value={startDate}
      onChange={(e) => onStartDateChange(e.target.value)}
      data-testid="start-date-input"
      aria-label="Start date"
    />
    <label htmlFor="end-date">End Date</label>
    <input
      id="end-date"
      type="date"
      value={endDate}
      onChange={(e) => onEndDateChange(e.target.value)}
      data-testid="end-date-input"
      aria-label="End date"
    />
  </div>
);

export interface AmountRangeFilterProps {
  minAmount: string;
  maxAmount: string;
  onMinAmountChange: (value: string) => void;
  onMaxAmountChange: (value: string) => void;
}

export const AmountRangeFilter: React.FC<AmountRangeFilterProps> = ({
  minAmount,
  maxAmount,
  onMinAmountChange,
  onMaxAmountChange,
}) => (
  <div className="filter-group" data-testid="amount-range-filter">
    <label htmlFor="min-amount">Min Amount</label>
    <input
      id="min-amount"
      type="number"
      value={minAmount}
      onChange={(e) => onMinAmountChange(e.target.value)}
      data-testid="min-amount-input"
      aria-label="Minimum amount"
    />
    <label htmlFor="max-amount">Max Amount</label>
    <input
      id="max-amount"
      type="number"
      value={maxAmount}
      onChange={(e) => onMaxAmountChange(e.target.value)}
      data-testid="max-amount-input"
      aria-label="Maximum amount"
    />
  </div>
);

export interface FilterPanelProps {
  startDate: string;
  endDate: string;
  minAmount: string;
  maxAmount: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onMinAmountChange: (value: string) => void;
  onMaxAmountChange: (value: string) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
}

export const FilterPanel: React.FC<FilterPanelProps> = ({
  startDate,
  endDate,
  minAmount,
  maxAmount,
  onStartDateChange,
  onEndDateChange,
  onMinAmountChange,
  onMaxAmountChange,
  onClearFilters,
  hasActiveFilters,
}) => (
  <div className="filter-panel" data-testid="filter-panel">
    <DateRangeFilter
      startDate={startDate}
      endDate={endDate}
      onStartDateChange={onStartDateChange}
      onEndDateChange={onEndDateChange}
    />
    <AmountRangeFilter
      minAmount={minAmount}
      maxAmount={maxAmount}
      onMinAmountChange={onMinAmountChange}
      onMaxAmountChange={onMaxAmountChange}
    />
    <button
      type="button"
      onClick={onClearFilters}
      disabled={!hasActiveFilters}
      data-testid="clear-filters-button"
      aria-label="Clear filters"
    >
      Clear Filters
    </button>
  </div>
);

export interface ValidationErrorProps {
  message: string | null;
}

export const ValidationError: React.FC<ValidationErrorProps> = ({ message }) => {
  if (!message) {
    return null;
  }
  return (
    <div
      className="validation-error"
      role="alert"
      data-testid="validation-error"
      aria-label="Validation error"
    >
      {message}
    </div>
  );
};

export interface ResultsCountProps {
  count: number;
  total: number;
}

export const ResultsCount: React.FC<ResultsCountProps> = ({ count, total }) => (
  <div className="results-count" data-testid="results-count" aria-live="polite">
    Showing {count} of {total} charges
  </div>
);

export interface LoadingStateProps {
  message?: string;
}

export const LoadingState: React.FC<LoadingStateProps> = ({
  message = 'Loading subscription history...',
}) => (
  <div className="loading-state" data-testid="loading-state" role="status" aria-live="polite">
    {message}
  </div>
);

export interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({ message, onRetry }) => (
  <div className="error-state" data-testid="error-state" role="alert">
    <p>{message}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} data-testid="retry-button" aria-label="Retry">
        Retry
      </button>
    )}
  </div>
);

export interface EmptyStateProps {
  message?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  message = 'No subscription charges found.',
}) => (
  <div className="empty-state" data-testid="empty-state" role="status">
    {message}
  </div>
);

export interface ChargeListProps {
  charges: SubscriptionCharge[];
  formatAmount: (amount: number) => string;
  formatDate: (date: string) => string;
}

export const ChargeList: React.FC<ChargeListProps> = ({
  charges,
  formatAmount,
  formatDate,
}) => (
  <ul className="charge-list" data-testid="charge-list" aria-label="Subscription charges">
    {charges.map((charge) => (
      <li
        key={charge.id}
        className="charge-item"
        data-testid={`charge-item-${charge.id}`}
        aria-label={`Charge ${charge.id}`}
      >
        <span className="charge-date" data-testid={`charge-date-${charge.id}`}>
          {formatDate(charge.date)}
        </span>
        <span className="charge-amount" data-testid={`charge-amount-${charge.id}`}>
          {formatAmount(charge.amount)}
        </span>
        <span className="charge-status" data-testid={`charge-status-${charge.id}`}>
          {charge.status}
        </span>
      </li>
    ))}
  </ul>
);

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalPages,
  onPageChange,
}) => {
  if (totalPages <= 1) {
    return null;
  }
  return (
    <nav className="pagination" data-testid="pagination" aria-label="Pagination">
      <button
        type="button"
        onClick={() => onPageChange(currentPage - 1)}
        disabled={currentPage <= 1}
        data-testid="prev-page-button"
        aria-label="Previous page"
      >
        Previous
      </button>
      <span data-testid="page-indicator" aria-label="Current page">
        Page {currentPage} of {totalPages}
      </span>
      <button
        type="button"
        onClick={() => onPageChange(currentPage + 1)}
        disabled={currentPage >= totalPages}
        data-testid="next-page-button"
        aria-label="Next page"
      >
        Next
      </button>
    </nav>
  );
};