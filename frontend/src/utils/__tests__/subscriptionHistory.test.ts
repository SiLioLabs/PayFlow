import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  csvCell,
  exportToCsv,
  hasActiveFilters,
  validateFilters,
  applyFilters,
} from '../subscriptionHistory';
import type { SubscriptionHistoryItem, SubscriptionFilters } from '../subscriptionHistory';

const makeItem = (overrides: Partial<SubscriptionHistoryItem> = {}): SubscriptionHistoryItem => ({
  id: 'sub_1',
  merchantId: 'merchant_1',
  merchantName: 'Acme Corp',
  planName: 'Pro',
  amount: 100,
  currency: 'USD',
  status: 'active',
  createdAt: '2024-01-15T10:00:00.000Z',
  ...overrides,
});

const emptyFilters = (): SubscriptionFilters => ({
  search: '',
  status: 'all',
  dateFrom: '',
  dateTo: '',
  minAmount: '',
  maxAmount: '',
});

describe('csvCell', () => {
  it('returns plain strings unchanged', () => {
    expect(csvCell('hello')).toBe('hello');
  });

  it('wraps values containing commas in quotes', () => {
    expect(csvCell('Acme, Corp')).toBe('"Acme, Corp"');
  });

  it('wraps values containing quotes and escapes inner quotes', () => {
    expect(csvCell('He said "hi"')).toBe('"He said ""hi"""');
  });

  it('wraps values containing newlines', () => {
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it('handles null and undefined as empty strings', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('stringifies numbers and booleans', () => {
    expect(csvCell(42)).toBe('42');
    expect(csvCell(true)).toBe('true');
  });
});

describe('exportToCsv', () => {
  let createObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let clickSpy: ReturnType<typeof vi.spyOn>;
  let appendChildSpy: ReturnType<typeof vi.spyOn>;
  let removeChildSpy: ReturnType<typeof vi.spyOn>;
  let capturedBlob: Blob | undefined;

  beforeEach(() => {
    capturedBlob = undefined;
    createObjectURLSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((blob: Blob | MediaSource) => {
        capturedBlob = blob as Blob;
        return 'blob:mock-url';
      });
    revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    appendChildSpy = vi
      .spyOn(document.body, 'appendChild')
      .mockImplementation((node) => node);
    removeChildSpy = vi
      .spyOn(document.body, 'removeChild')
      .mockImplementation((node) => node);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a blob, triggers a download and cleans up', async () => {
    const items = [
      makeItem(),
      makeItem({ id: 'sub_2', merchantName: 'Globex, Inc', amount: 250 }),
    ];

    exportToCsv(items);

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-url');
    expect(appendChildSpy).toHaveBeenCalledTimes(1);
    expect(removeChildSpy).toHaveBeenCalledTimes(1);

    expect(capturedBlob).toBeDefined();
    const text = await capturedBlob!.text();
    const lines = text.split('\n');

    expect(lines[0]).toContain('Merchant');
    expect(lines[0]).toContain('Plan');
    expect(lines[0]).toContain('Amount');
    expect(lines[0]).toContain('Status');

    expect(lines[1]).toContain('Acme Corp');
    expect(lines[1]).toContain('Pro');
    expect(lines[1]).toContain('100');
    expect(lines[1]).toContain('active');

    expect(lines[2]).toContain('"Globex, Inc"');
    expect(lines[2]).toContain('250');
  });

  it('escapes commas and quotes in exported rows', async () => {
    const items = [makeItem({ merchantName: 'O"Brien, Ltd' })];

    exportToCsv(items);

    const text = await capturedBlob!.text();
    expect(text).toContain('"O""Brien, Ltd"');
  });

  it('handles an empty list by exporting only the header row', async () => {
    exportToCsv([]);

    const text = await capturedBlob!.text();
    const lines = text.split('\n').filter((l) => l.length > 0);
    expect(lines).toHaveLength(1);
  });
});

describe('hasActiveFilters', () => {
  it('returns false when no filters are set', () => {
    expect(hasActiveFilters(emptyFilters())).toBe(false);
  });

  it('returns true when search is set', () => {
    expect(hasActiveFilters({ ...emptyFilters(), search: 'acme' })).toBe(true);
  });

  it('returns true when status is not "all"', () => {
    expect(hasActiveFilters({ ...emptyFilters(), status: 'active' })).toBe(true);
  });

  it('returns true when a date bound is set', () => {
    expect(hasActiveFilters({ ...emptyFilters(), dateFrom: '2024-01-01' })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), dateTo: '2024-12-31' })).toBe(true);
  });

  it('returns true when an amount bound is set', () => {
    expect(hasActiveFilters({ ...emptyFilters(), minAmount: '10' })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), maxAmount: '500' })).toBe(true);
  });

  it('treats whitespace-only search as inactive', () => {
    expect(hasActiveFilters({ ...emptyFilters(), search: '   ' })).toBe(false);
  });
});

describe('validateFilters', () => {
  it('returns no errors for valid filters', () => {
    const errors = validateFilters({
      ...emptyFilters(),
      dateFrom: '2024-01-01',
      dateTo: '2024-12-31',
      minAmount: '10',
      maxAmount: '100',
    });
    expect(errors).toEqual({});
  });

  it('returns no errors for empty filters', () => {
    expect(validateFilters(emptyFilters())).toEqual({});
  });

  it('flags dateFrom after dateTo', () => {
    const errors = validateFilters({
      ...emptyFilters(),
      dateFrom: '2024-12-31',
      dateTo: '2024-01-01',
    });
    expect(errors.dateRange).toBeDefined();
  });

  it('flags minAmount greater than maxAmount', () => {
    const errors = validateFilters({
      ...emptyFilters(),
      minAmount: '500',
      maxAmount: '100',
    });
    expect(errors.amountRange).toBeDefined();
  });

  it('flags negative amounts', () => {
    const errors = validateFilters({
      ...emptyFilters(),
      minAmount: '-5',
    });
    expect(errors.minAmount).toBeDefined();
  });

  it('flags non-numeric amounts', () => {
    const errors = validateFilters({
      ...emptyFilters(),
      maxAmount: 'abc',
    });
    expect(errors.maxAmount).toBeDefined();
  });

  it('allows equal date and amount bounds', () => {
    const errors = validateFilters({
      ...emptyFilters(),
      dateFrom: '2024-06-01',
      dateTo: '2024-06-01',
      minAmount: '50',
      maxAmount: '50',
    });
    expect(errors).toEqual({});
  });
});

describe('applyFilters', () => {
  const items: SubscriptionHistoryItem[] = [
    makeItem({
      id: 'a',
      merchantName: 'Acme Corp',
      status: 'active',
      amount: 50,
      createdAt: '2024-01-10T00:00:00.000Z',
    }),
    makeItem({
      id: 'b',
      merchantName: 'Globex',
      status: 'cancelled',
      amount: 150,
      createdAt: '2024-03-20T00:00:00.000Z',
    }),
    makeItem({
      id: 'c',
      merchantName: 'Initech',
      status: 'active',
      amount: 300,
      createdAt: '2024-06-15T00:00:00.000Z',
    }),
  ];

  it('returns all items when no filters are active', () => {
    expect(applyFilters(items, emptyFilters())).toHaveLength(3);
  });

  it('filters by search term (case-insensitive)', () => {
    const result = applyFilters(items, { ...emptyFilters(), search: 'acme' });
    expect(result.map((i) => i.id)).toEqual(['a']);
  });

  it('filters by status', () => {
    const result = applyFilters(items, { ...emptyFilters(), status: 'active' });
    expect(result.map((i) => i.id)).toEqual(['a', 'c']);
  });

  it('filters by dateFrom inclusive', () => {
    const result = applyFilters(items, {
      ...emptyFilters(),
      dateFrom: '2024-03-20',
    });
    expect(result.map((i) => i.id)).toEqual(['b', 'c']);
  });

  it('filters by dateTo inclusive', () => {
    const result = applyFilters(items, {
      ...emptyFilters(),
      dateTo: '2024-03-20',
    });
    expect(result.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('filters by date range', () => {
    const result = applyFilters(items, {
      ...emptyFilters(),
      dateFrom: '2024-02-01',
      dateTo: '2024-05-01',
    });
    expect(result.map((i) => i.id)).toEqual(['b']);
  });

  it('filters by minAmount inclusive', () => {
    const result = applyFilters(items, { ...emptyFilters(), minAmount: '150' });
    expect(result.map((i) => i.id)).toEqual(['b', 'c']);
  });

  it('filters by maxAmount inclusive', () => {
    const result = applyFilters(items, { ...emptyFilters(), maxAmount: '150' });
    expect(result.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('filters by amount range', () => {
    const result = applyFilters(items, {
      ...emptyFilters(),
      minAmount: '60',
      maxAmount: '200',
    });
    expect(result.map((i) => i.id)).toEqual(['b']);
  });

  it('combines multiple filters', () => {
    const result = applyFilters(items, {
      ...emptyFilters(),
      status: 'active',
      minAmount: '100',
    });
    expect(result.map((i) => i.id)).toEqual(['c']);
  });

  it('returns an empty array when nothing matches', () => {
    const result = applyFilters(items, { ...emptyFilters(), search: 'nope' });
    expect(result).toEqual([]);
  });

  it('does not mutate the input array', () => {
    const copy = [...items];
    applyFilters(items, { ...emptyFilters(), status: 'active' });
    expect(items).toEqual(copy);
  });
});