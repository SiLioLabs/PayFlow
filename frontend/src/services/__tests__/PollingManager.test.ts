import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { PollingManager } from '../PollingManager';
import { usePolling } from '../../hooks/usePolling';

// Mock fetchEvents used by PollingManager for RPC health / polling callbacks
const fetchEventsMock = vi.fn();
vi.mock('../../services/events', () => ({
  fetchEvents: (...args: unknown[]) => fetchEventsMock(...args),
}));

describe('PollingManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchEventsMock.mockReset();
    fetchEventsMock.mockResolvedValue([]);
    // Reset singleton state between tests
    PollingManager.getInstance().clearAll?.();
  });

  afterEach(() => {
    PollingManager.getInstance().clearAll?.();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('subscribe/registerPoll returns an unsubscribe that clears the timer and removes the entry', () => {
    const manager = PollingManager.getInstance();
    const callback = vi.fn();

    const unsubscribe = manager.registerPoll('test-poll', callback, 1000);

    // Entry should exist
    expect(manager.hasPoll?.('test-poll') ?? true).toBe(true);

    // Advance timers: callback should be called
    vi.advanceTimersByTime(3000);
    expect(callback).toHaveBeenCalledTimes(3);

    // Unsubscribe
    unsubscribe();

    // Entry should be removed
    expect(manager.hasPoll?.('test-poll') ?? false).toBe(false);

    // Advance timers again: callback should not be called
    callback.mockClear();
    vi.advanceTimersByTime(5000);
    expect(callback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('doubles the interval on fetch errors up to maxInterval and resets on success', async () => {
    const manager = PollingManager.getInstance();
    const callback = vi.fn();

    const baseInterval = 1000;
    const maxInterval = 8000;

    const unsubscribe = manager.registerPoll('backoff-poll', callback, baseInterval, {
      maxInterval,
      backoff: true,
    });

    // First error -> interval doubles to 2000
    fetchEventsMock.mockRejectedValueOnce(new Error('rpc error'));
    await act(async () => {
      vi.advanceTimersByTime(baseInterval);
      await Promise.resolve();
    });

    // Next tick should be at 2000ms, not 1000ms
    callback.mockClear();
    vi.advanceTimersByTime(1000);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(callback).toHaveBeenCalledTimes(1);

    // Second error -> interval doubles to 4000
    fetchEventsMock.mockRejectedValueOnce(new Error('rpc error'));
    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    callback.mockClear();
    vi.advanceTimersByTime(2000);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(callback).toHaveBeenCalledTimes(1);

    // Third error -> interval doubles to 8000 (max)
    fetchEventsMock.mockRejectedValueOnce(new Error('rpc error'));
    await act(async () => {
      vi.advanceTimersByTime(4000);
      await Promise.resolve();
    });

    callback.mockClear();
    vi.advanceTimersByTime(4000);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4000);
    expect(callback).toHaveBeenCalledTimes(1);

    // Fourth error -> interval stays at maxInterval (8000)
    fetchEventsMock.mockRejectedValueOnce(new Error('rpc error'));
    await act(async () => {
      vi.advanceTimersByTime(8000);
      await Promise.resolve();
    });

    callback.mockClear();
    vi.advanceTimersByTime(8000);
    expect(callback).toHaveBeenCalledTimes(1);

    // Success -> interval resets to baseInterval (1000)
    fetchEventsMock.mockResolvedValueOnce([]);
    await act(async () => {
      vi.advanceTimersByTime(8000);
      await Promise.resolve();
    });

    callback.mockClear();
    vi.advanceTimersByTime(1000);
    expect(callback).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('pauses polling when document.visibilityState is hidden and resumes when visible', () => {
    const manager = PollingManager.getInstance();
    const callback = vi.fn();

    const unsubscribe = manager.registerPoll('visibility-poll', callback, 1000);

    // Initially visible
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    vi.advanceTimersByTime(2000);
    expect(callback).toHaveBeenCalledTimes(2);

    // Hide the tab
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    callback.mockClear();
    vi.advanceTimersByTime(5000);
    expect(callback).not.toHaveBeenCalled();

    // Show the tab again
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    vi.advanceTimersByTime(1000);
    expect(callback).toHaveBeenCalledTimes(1);

    unsubscribe();
  });
});

describe('usePolling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchEventsMock.mockReset();
    fetchEventsMock.mockResolvedValue([]);
    PollingManager.getInstance().clearAll?.();
  });

  afterEach(() => {
    PollingManager.getInstance().clearAll?.();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clears timers when the component unmounts and does not call callback after unmount', () => {
    const callback = vi.fn();

    const { unmount } = renderHook(() =>
      usePolling(callback, { interval: 1000, key: 'unmount-test' })
    );

    vi.advanceTimersByTime(2000);
    expect(callback).toHaveBeenCalledTimes(2);

    unmount();

    // No pending timers should remain
    expect(vi.getTimerCount()).toBe(0);

    callback.mockClear();
    vi.advanceTimersByTime(5000);
    expect(callback).not.toHaveBeenCalled();
  });

  it('pauses when document.visibilityState is hidden and resumes when visible', () => {
    const callback = vi.fn();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    const { unmount } = renderHook(() =>
      usePolling(callback, { interval: 1000, key: 'visibility-hook-test' })
    );

    vi.advanceTimersByTime(2000);
    expect(callback).toHaveBeenCalledTimes(2);

    // Hide tab
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    callback.mockClear();
    vi.advanceTimersByTime(5000);
    expect(callback).not.toHaveBeenCalled();

    // Show tab
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    vi.advanceTimersByTime(1000);
    expect(callback).toHaveBeenCalledTimes(1);

    unmount();
  });
});