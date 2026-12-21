import { describe, expect, it } from 'vitest';
import {
  calculateRefundPreview,
  compareSubscribers,
  deriveStatus,
  filterSubscribers,
  formatInterval,
  parseStroops,
  type SubscriberRow,
} from '../merchantSubscriberTable';

const makeRow = (overrides: Partial<SubscriberRow> = {}): SubscriberRow => ({
  id: 'sub-1',
  subscriber: 'GABC123',
  plan: 'Monthly',
  interval: 30,
  amount: '10000000',
  status: 'active',
  nextPaymentAt: '2024-06-01T00:00:00.000Z',
  createdAt: '2024-01-01T00:00:00.000Z',
  ...overrides,
});

describe('formatInterval', () => {
  it('formats daily intervals', () => {
    expect(formatInterval(1)).toBe('Daily');
    expect(formatInterval(7)).toBe('Weekly');
  });

  it('formats monthly buckets', () => {
    expect(formatInterval(30)).toBe('Monthly');
    expect(formatInterval(31)).toBe('Monthly');
  });

  it('formats quarterly and yearly buckets', () => {
    expect(formatInterval(90)).toBe('Quarterly');
    expect(formatInterval(365)).toBe('Yearly');
  });

  it('falls back to a day count for unknown intervals', () => {
    expect(formatInterval(45)).toBe('Every 45 days');
    expect(formatInterval(0)).toBe('Every 0 days');
  });
});

describe('deriveStatus', () => {
  const now = new Date('2024-06-15T00:00:00.000Z');

  it('returns active when the next payment is in the future', () => {
    const row = makeRow({ nextPaymentAt: '2024-07-01T00:00:00.000Z' });
    expect(deriveStatus(row, now)).toBe('active');
  });

  it('returns overdue when the next payment is in the past', () => {
    const row = makeRow({ nextPaymentAt: '2024-05-01T00:00:00.000Z' });
    expect(deriveStatus(row, now)).toBe('overdue');
  });

  it('returns overdue when the next payment is exactly now', () => {
    const row = makeRow({ nextPaymentAt: now.toISOString() });
    expect(deriveStatus(row, now)).toBe('overdue');
  });

  it('preserves cancelled status regardless of dates', () => {
    const row = makeRow({
      status: 'cancelled',
      nextPaymentAt: '2024-05-01T00:00:00.000Z',
    });
    expect(deriveStatus(row, now)).toBe('cancelled');
  });

  it('treats missing next payment dates as active', () => {
    const row = makeRow({ nextPaymentAt: undefined });
    expect(deriveStatus(row, now)).toBe('active');
  });
});

describe('parseStroops', () => {
  it('parses integer stroop strings', () => {
    expect(parseStroops('10000000')).toBe(10000000);
  });

  it('parses numeric values', () => {
    expect(parseStroops(2500000)).toBe(2500000);
  });

  it('falls back to zero for invalid input', () => {
    expect(parseStroops('not-a-number')).toBe(0);
    expect(parseStroops('')).toBe(0);
    expect(parseStroops(undefined)).toBe(0);
    expect(parseStroops(null)).toBe(0);
  });

  it('falls back to zero for non-finite values', () => {
    expect(parseStroops('Infinity')).toBe(0);
    expect(parseStroops(NaN)).toBe(0);
  });
});

describe('calculateRefundPreview', () => {
  it('returns the full amount when no payments have been made', () => {
    const preview = calculateRefundPreview({
      amount: '10000000',
      interval: 30,
      lastPaymentAt: undefined,
      now: new Date('2024-06-15T00:00:00.000Z'),
    });

    expect(preview.refundable).toBe(10000000);
    expect(preview.used).toBe(0);
    expect(preview.percent).toBe(100);
  });

  it('prorates the refund based on elapsed days', () => {
    const preview = calculateRefundPreview({
      amount: '30000000',
      interval: 30,
      lastPaymentAt: '2024-06-05T00:00:00.000Z',
      now: new Date('2024-06-15T00:00:00.000Z'),
    });

    expect(preview.used).toBe(10000000);
    expect(preview.refundable).toBe(20000000);
    expect(preview.percent).toBe(67);
  });

  it('never returns a negative refund when the period has fully elapsed', () => {
    const preview = calculateRefundPreview({
      amount: '10000000',
      interval: 30,
      lastPaymentAt: '2024-01-01T00:00:00.000Z',
      now: new Date('2024-06-15T00:00:00.000Z'),
    });

    expect(preview.refundable).toBe(0);
    expect(preview.used).toBe(10000000);
    expect(preview.percent).toBe(0);
  });

  it('handles invalid amounts and intervals gracefully', () => {
    const preview = calculateRefundPreview({
      amount: 'invalid',
      interval: 0,
      lastPaymentAt: '2024-06-05T00:00:00.000Z',
      now: new Date('2024-06-15T00:00:00.000Z'),
    });

    expect(preview.refundable).toBe(0);
    expect(preview.used).toBe(0);
    expect(preview.percent).toBe(0);
  });
});

describe('filterSubscribers', () => {
  const rows: SubscriberRow[] = [
    makeRow({ id: 'a', subscriber: 'GAAA111', plan: 'Monthly', status: 'active' }),
    makeRow({ id: 'b', subscriber: 'GBBB222', plan: 'Yearly', status: 'overdue' }),
    makeRow({ id: 'c', subscriber: 'GCCC333', plan: 'Monthly', status: 'cancelled' }),
  ];

  it('returns all rows when no filters are applied', () => {
    expect(filterSubscribers(rows, {})).toHaveLength(3);
  });

  it('filters by search term across subscriber and plan', () => {
    expect(filterSubscribers(rows, { search: 'gbbb' }).map((r) => r.id)).toEqual(['b']);
    expect(filterSubscribers(rows, { search: 'monthly' }).map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('filters by status', () => {
    expect(filterSubscribers(rows, { status: 'overdue' }).map((r) => r.id)).toEqual(['b']);
  });

  it('combines search and status filters', () => {
    expect(
      filterSubscribers(rows, { search: 'monthly', status: 'active' }).map((r) => r.id),
    ).toEqual(['a']);
  });

  it('ignores whitespace-only search terms', () => {
    expect(filterSubscribers(rows, { search: '   ' })).toHaveLength(3);
  });
});

describe('compareSubscribers', () => {
  it('sorts by subscriber ascending and descending', () => {
    const rows = [
      makeRow({ id: 'b', subscriber: 'GBBB' }),
      makeRow({ id: 'a', subscriber: 'GAAA' }),
      makeRow({ id: 'c', subscriber: 'GCCC' }),
    ];

    expect([...rows].sort((x, y) => compareSubscribers(x, y, 'subscriber', 'asc')).map((r) => r.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect([...rows].sort((x, y) => compareSubscribers(x, y, 'subscriber', 'desc')).map((r) => r.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });

  it('sorts by amount numerically rather than lexicographically', () => {
    const rows = [
      makeRow({ id: 'small', amount: '9000000' }),
      makeRow({ id: 'large', amount: '100000000' }),
      makeRow({ id: 'medium', amount: '20000000' }),
    ];

    expect([...rows].sort((x, y) => compareSubscribers(x, y, 'amount', 'asc')).map((r) => r.id)).toEqual([
      'small',
      'medium',
      'large',
    ]);
  });

  it('sorts by next payment date', () => {
    const rows = [
      makeRow({ id: 'later', nextPaymentAt: '2024-08-01T00:00:00.000Z' }),
      makeRow({ id: 'earlier', nextPaymentAt: '2024-06-01T00:00:00.000Z' }),
    ];

    expect([...rows].sort((x, y) => compareSubscribers(x, y, 'nextPaymentAt', 'asc')).map((r) => r.id)).toEqual([
      'earlier',
      'later',
    ]);
  });

  it('returns zero for equal values', () => {
    const row = makeRow();
    expect(compareSubscribers(row, { ...row }, 'subscriber', 'asc')).toBe(0);
  });
});