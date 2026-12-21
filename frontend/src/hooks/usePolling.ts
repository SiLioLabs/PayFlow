/**
 * usePolling - Runs a callback repeatedly on a fixed interval.
 *
 * Scheduling is delegated to PollingManager so timers pause on hidden tabs,
 * respect backoff/RPC health, and are cleaned up on unmount.
 *
 * Also fires the callback on tab refocus / visibility change (cooldown-throttled)
 * unless refreshOnVisibility is false.
 * unless refreshOnVisibility is false. Timers are unaffected.
 *
 * @param options - Polling configuration.
 * @param options.callback - Function invoked on each interval tick and on visibility refresh.
 * @param options.interval - Interval in milliseconds between callback invocations.
 * @param options.enabled - Whether polling is active. Defaults to `true`.
 * @param options.refreshOnVisibility - Whether to also invoke the callback on tab refocus /
 *   visibility change. Defaults to `true`.
 * @returns void
 *
 * @remarks
 * Side effects: registers a `setInterval` timer that is cleared on unmount or when
 * `interval`/`enabled` change, and subscribes to visibility/focus refresh events via
 * `useVisibilityRefresh`. The latest `callback` is always used through a ref, so the
 * timer is not restarted when the callback identity changes.
 *
 * @example
 * ```tsx
 * usePolling({
 *   callback: () => fetchStatus(),
 *   interval: 5000,
 *   enabled: isActive,
 *   refreshOnVisibility: true,
 * });
 * ```
 */
import { useEffect, useRef } from "react";
import { useVisibilityRefresh } from "./useVisibilityRefresh";
import { pollingManager } from "../services/PollingManager";

interface UsePollingOptions {
  callback: () => void;
  interval: number;
  enabled?: boolean;
  refreshOnVisibility?: boolean;
}

export function usePolling({
  callback,
  interval,
  enabled = true,
  refreshOnVisibility = true,
}: UsePollingOptions) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useVisibilityRefresh(
    () => callbackRef.current(),
    { enabled: enabled && refreshOnVisibility }
  );

  useEffect(() => {
    if (!enabled) return;
    const unsubscribe = pollingManager.registerPoll(
      () => callbackRef.current(),
      interval
    );
    return () => {
      unsubscribe();
    };
  }, [interval, enabled]);
}