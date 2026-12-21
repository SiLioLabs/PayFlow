import React from 'react';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AlertCircle } from 'lucide-react';

export type SubscriberFilter = 'all' | 'active' | 'cancelled' | 'past_due';

export interface SubscriberFilterTab {
  key: SubscriberFilter;
  label: string;
  count?: number;
}

export interface SubscriberFilterTabsProps {
  tabs: SubscriberFilterTab[];
  activeFilter: SubscriberFilter;
  onFilterChange: (filter: SubscriberFilter) => void;
}

export const SubscriberFilterTabs: React.FC<SubscriberFilterTabsProps> = ({
  tabs,
  activeFilter,
  onFilterChange,
}) => {
  return (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Subscriber filters">
      {tabs.map((tab) => (
        <Button
          key={tab.key}
          variant={activeFilter === tab.key ? 'default' : 'outline'}
          size="sm"
          role="tab"
          aria-selected={activeFilter === tab.key}
          data-testid={`filter-tab-${tab.key}`}
          onClick={() => onFilterChange(tab.key)}
        >
          {tab.label}
          {typeof tab.count === 'number' && (
            <span className="ml-2 text-xs opacity-80">({tab.count})</span>
          )}
        </Button>
      ))}
    </div>
  );
};

export type SortDirection = 'asc' | 'desc';

export interface SortIconProps {
  direction: SortDirection | null;
}

export const SortIcon: React.FC<SortIconProps> = ({ direction }) => {
  if (direction === 'asc') {
    return <ArrowUp className="ml-1 h-4 w-4" aria-hidden="true" />;
  }
  if (direction === 'desc') {
    return <ArrowDown className="ml-1 h-4 w-4" aria-hidden="true" />;
  }
  return <ArrowUpDown className="ml-1 h-4 w-4 opacity-50" aria-hidden="true" />;
};

export type SubscriberSortField =
  | 'email'
  | 'status'
  | 'created_at'
  | 'current_period_end';

export interface SubscriberTableHeaderProps {
  sortField: SubscriberSortField | null;
  sortDirection: SortDirection | null;
  onSort: (field: SubscriberSortField) => void;
}

export const SubscriberTableHeader: React.FC<SubscriberTableHeaderProps> = ({
  sortField,
  sortDirection,
  onSort,
}) => {
  const renderSortableHead = (field: SubscriberSortField, label: string) => {
    const isActive = sortField === field;
    return (
      <TableHead>
        <button
          type="button"
          className="inline-flex items-center font-medium hover:text-foreground"
          onClick={() => onSort(field)}
          aria-sort={
            isActive
              ? sortDirection === 'asc'
                ? 'ascending'
                : 'descending'
              : 'none'
          }
          data-testid={`sort-${field}`}
        >
          {label}
          <SortIcon direction={isActive ? sortDirection : null} />
        </button>
      </TableHead>
    );
  };

  return (
    <TableHeader>
      <TableRow>
        {renderSortableHead('email', 'Email')}
        {renderSortableHead('status', 'Status')}
        {renderSortableHead('created_at', 'Subscribed')}
        {renderSortableHead('current_period_end', 'Renews / Ends')}
        <TableHead>Actions</TableHead>
      </TableRow>
    </TableHeader>
  );
};

export interface SubscriberRowData {
  id: string;
  email: string;
  status: string;
  created_at: string;
  current_period_end?: string | null;
  refunded?: boolean;
}

export interface SubscriberTableRowProps {
  subscriber: SubscriberRowData;
  formattedCreatedAt: string;
  formattedPeriodEnd: string;
  statusLabel: string;
  statusVariant: 'default' | 'secondary' | 'destructive' | 'outline';
  onRefund?: (subscriberId: string) => void;
  isRefunding?: boolean;
}

export const SubscriberTableRow: React.FC<SubscriberTableRowProps> = ({
  subscriber,
  formattedCreatedAt,
  formattedPeriodEnd,
  statusLabel,
  statusVariant,
  onRefund,
  isRefunding = false,
}) => {
  return (
    <TableRow data-testid={`subscriber-row-${subscriber.id}`}>
      <TableCell className="font-medium">{subscriber.email}</TableCell>
      <TableCell>
        <Badge variant={statusVariant} data-testid={`subscriber-status-${subscriber.id}`}>
          {statusLabel}
        </Badge>
      </TableCell>
      <TableCell>{formattedCreatedAt}</TableCell>
      <TableCell>{formattedPeriodEnd}</TableCell>
      <TableCell>
        {onRefund && !subscriber.refunded && (
          <Button
            variant="outline"
            size="sm"
            disabled={isRefunding}
            onClick={() => onRefund(subscriber.id)}
            data-testid={`refund-button-${subscriber.id}`}
          >
            {isRefunding ? 'Refunding...' : 'Refund'}
          </Button>
        )}
        {subscriber.refunded && (
          <Badge variant="secondary" data-testid={`refunded-badge-${subscriber.id}`}>
            Refunded
          </Badge>
        )}
      </TableCell>
    </TableRow>
  );
};

export interface SubscriberEmptyStateProps {
  hasFilters: boolean;
}

export const SubscriberEmptyState: React.FC<SubscriberEmptyStateProps> = ({ hasFilters }) => {
  return (
    <div
      className="flex flex-col items-center justify-center py-12 text-center"
      data-testid={hasFilters ? 'no-results-state' : 'empty-state'}
    >
      <p className="text-lg font-medium">
        {hasFilters ? 'No subscribers match your filters' : 'No subscribers yet'}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {hasFilters
          ? 'Try adjusting or clearing your filters.'
          : 'Subscribers will appear here once they subscribe.'}
      </p>
    </div>
  );
};

export interface RefundErrorDisplayProps {
  error: string | null;
}

export const RefundErrorDisplay: React.FC<RefundErrorDisplayProps> = ({ error }) => {
  if (!error) return null;
  return (
    <Alert variant="destructive" data-testid="refund-error" role="alert">
      <AlertCircle className="h-4 w-4" />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
};