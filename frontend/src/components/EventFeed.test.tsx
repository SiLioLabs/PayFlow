import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import EventFeed from './EventFeed';
import SubscriptionHistory from './SubscriptionHistory';

/**
 * Performance / virtualisation benchmark for EventFeed and SubscriptionHistory.
 *
 * Issue #1643: long lists must be virtualised so that only a small visible
 * window of DOM rows is mounted, while keyboard navigation and screen-reader
 * row counts are preserved.
 *
 * The measured render time and DOM node count are recorded in the test output
 * (see `recordBenchmark`) so the improvement is documented in CI logs.
 */

const ROW_COUNT = 5000;

// A generous upper bound for the mounted window. A virtualised list should
// mount far fewer than 5,000 rows (typically ~10-40 depending on viewport and
// overscan). We assert well below the full list size to catch regressions.
const MAX_MOUNTED_ROWS = 200;

interface BenchmarkRecord {
  component: string;
  rows: number;
  mountedRows: number;
  totalDomNodes: number;
  renderMs: number;
}

const benchmarkRecords: BenchmarkRecord[] = [];

function recordBenchmark(record: BenchmarkRecord): void {
  benchmarkRecords.push(record);
  // eslint-disable-next-line no-console
  console.info(
    `[benchmark] ${record.component}: rows=${record.rows} ` +
      `mountedRows=${record.mountedRows} totalDomNodes=${record.totalDomNodes} ` +
      `renderMs=${record.renderMs.toFixed(2)}`,
  );
}

function makeEvents(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `event-${i}`,
    type: i % 2 === 0 ? 'transfer' : 'mint',
    timestamp: new Date(Date.UTC(2024, 0, 1, 0, 0, i)).toISOString(),
    amount: String(i + 1),
    contractId: `C${String(i).padStart(4, '0')}`,
    txHash: `0x${i.toString(16).padStart(64, '0')}`,
  }));
}

function makeHistory(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `sub-${i}`,
    planId: `plan-${i % 10}`,
    status: i % 3 === 0 ? 'active' : i % 3 === 1 ? 'cancelled' : 'expired',
    startedAt: new Date(Date.UTC(2024, 0, 1, 0, 0, i)).toISOString(),
    endedAt: i % 3 === 0 ? null : new Date(Date.UTC(2024, 1, 1, 0, 0, i)).toISOString(),
    amount: String(i + 1),
  }));
}

function countDomNodes(container: HTMLElement): number {
  return container.querySelectorAll('*').length;
}

function getMountedRows(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('[role="listitem"], [role="row"]'),
  );
}

function measureRender(element: React.ReactElement): {
  container: HTMLElement;
  renderMs: number;
} {
  const start = performance.now();
  const { container } = render(element);
  const renderMs = performance.now() - start;
  return { container, renderMs };
}

describe('EventFeed virtualisation benchmark (#1643)', () => {
  beforeEach(() => {
    // jsdom does not implement layout; give the virtual list a viewport so it
    // mounts a bounded window of rows.
    Object.defineProperty(window, 'innerHeight', { value: 800, writable: true });
    Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('mounts only a small visible window for 5,000 rows and reports full aria-rowcount', () => {
    const events = makeEvents(ROW_COUNT);
    const { container, renderMs } = measureRender(<EventFeed events={events} />);

    const mountedRows = getMountedRows(container);
    const totalDomNodes = countDomNodes(container);

    recordBenchmark({
      component: 'EventFeed',
      rows: ROW_COUNT,
      mountedRows: mountedRows.length,
      totalDomNodes,
      renderMs,
    });

    expect(mountedRows.length).toBeGreaterThan(0);
    expect(mountedRows.length).toBeLessThan(MAX_MOUNTED_ROWS);
    expect(mountedRows.length).toBeLessThan(ROW_COUNT);

    // Screen-reader row count must report the full list size.
    const list = container.querySelector('[role="list"], [role="grid"], [role="table"]');
    expect(list).not.toBeNull();
    expect(list?.getAttribute('aria-rowcount')).toBe(String(ROW_COUNT));
  });

  it('keeps keyboard navigation moving focus between rows', () => {
    const events = makeEvents(ROW_COUNT);
    const { container } = render(<EventFeed events={events} />);

    const list = container.querySelector<HTMLElement>(
      '[role="list"], [role="grid"], [role="table"]',
    );
    expect(list).not.toBeNull();

    const rows = getMountedRows(container);
    expect(rows.length).toBeGreaterThan(1);

    const firstRow = rows[0];
    firstRow.focus();
    expect(document.activeElement).toBe(firstRow);

    fireEvent.keyDown(firstRow, { key: 'ArrowDown' });
    const afterDown = document.activeElement as HTMLElement | null;
    expect(afterDown).not.toBeNull();
    expect(afterDown).not.toBe(firstRow);
    expect(rows).toContain(afterDown);

    fireEvent.keyDown(afterDown as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(firstRow);
  });
});

describe('SubscriptionHistory virtualisation benchmark (#1643)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerHeight', { value: 800, writable: true });
    Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('mounts only a small visible window for 5,000 rows and reports full aria-rowcount', () => {
    const history = makeHistory(ROW_COUNT);
    const { container, renderMs } = measureRender(
      <SubscriptionHistory history={history} />,
    );

    const mountedRows = getMountedRows(container);
    const totalDomNodes = countDomNodes(container);

    recordBenchmark({
      component: 'SubscriptionHistory',
      rows: ROW_COUNT,
      mountedRows: mountedRows.length,
      totalDomNodes,
      renderMs,
    });

    expect(mountedRows.length).toBeGreaterThan(0);
    expect(mountedRows.length).toBeLessThan(MAX_MOUNTED_ROWS);
    expect(mountedRows.length).toBeLessThan(ROW_COUNT);

    const list = container.querySelector('[role="list"], [role="grid"], [role="table"]');
    expect(list).not.toBeNull();
    expect(list?.getAttribute('aria-rowcount')).toBe(String(ROW_COUNT));
  });

  it('keeps keyboard navigation moving focus between rows', () => {
    const history = makeHistory(ROW_COUNT);
    const { container } = render(<SubscriptionHistory history={history} />);

    const rows = getMountedRows(container);
    expect(rows.length).toBeGreaterThan(1);

    const firstRow = rows[0];
    firstRow.focus();
    expect(document.activeElement).toBe(firstRow);

    fireEvent.keyDown(firstRow, { key: 'ArrowDown' });
    const afterDown = document.activeElement as HTMLElement | null;
    expect(afterDown).not.toBeNull();
    expect(afterDown).not.toBe(firstRow);
    expect(rows).toContain(afterDown);

    fireEvent.keyDown(afterDown as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(firstRow);
  });
});

describe('virtualisation benchmark summary (#1643)', () => {
  it('records measured render time and DOM node counts', () => {
    // Emit a consolidated summary so the benchmark is visible in test output.
    // eslint-disable-next-line no-console
    console.info(
      '[benchmark summary] ' +
        JSON.stringify(
          benchmarkRecords.map((r) => ({
            component: r.component,
            rows: r.rows,
            mountedRows: r.mountedRows,
            totalDomNodes: r.totalDomNodes,
            renderMs: Number(r.renderMs.toFixed(2)),
          })),
        ),
    );

    // Every recorded benchmark must show a bounded mounted window.
    for (const record of benchmarkRecords) {
      expect(record.mountedRows).toBeLessThan(MAX_MOUNTED_ROWS);
      expect(record.mountedRows).toBeLessThan(record.rows);
    }
  });
});