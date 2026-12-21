import type { Subscription } from '../types';

export interface FilterState {
  status: string;
  plan: string;
  dateFrom: string;
  dateTo: string;
  search: string;
}

export const EMPTY_FILTERS: FilterState = {
  status: '',
  plan: '',
  dateFrom: '',
  dateTo: '',
  search: '',
};

export function truncateHash(hash: string, start = 6, end = 4): string {
  if (!hash) return '';
  if (hash.length <= start + end + 3) return hash;
  return `${hash.slice(0, start)}...${hash.slice(-end)}`;
}

export function csvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportToCsv(filename: string, rows: unknown[][]): void {
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function hasActiveFilters(filters: FilterState): boolean {
  return Boolean(
    filters.status ||
      filters.plan ||
      filters.dateFrom ||
      filters.dateTo ||
      filters.search.trim()
  );
}

export function validateFilters(filters: FilterState): string | null {
  if (filters.dateFrom && filters.dateTo) {
    const from = new Date(filters.dateFrom);
    const to = new Date(filters.dateTo);
    if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && from > to) {
      return 'Start date must be before end date';
    }
  }
  return null;
}

export function applyFilters(
  subscriptions: Subscription[],
  filters: FilterState
): Subscription[] {
  const search = filters.search.trim().toLowerCase();
  const fromTime = filters.dateFrom ? new Date(filters.dateFrom).getTime() : null;
  const toTime = filters.dateTo ? new Date(filters.dateTo).getTime() : null;

  return subscriptions.filter((sub) => {
    if (filters.status && sub.status !== filters.status) return false;
    if (filters.plan && sub.plan !== filters.plan) return false;

    const createdTime = new Date(sub.createdAt).getTime();
    if (fromTime !== null && !Number.isNaN(fromTime) && createdTime < fromTime) {
      return false;
    }
    if (toTime !== null && !Number.isNaN(toTime) && createdTime > toTime) {
      return false;
    }

    if (search) {
      const haystack = [
        sub.id,
        sub.plan,
        sub.status,
        sub.merchantId,
        sub.merchantName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }

    return true;
  });
}