/**
 * usePolling - Runs a callback repeatedly on a fixed interval.
 *
 * Scheduling is delegated to PollingManager so timers pause on hidden tabs,
 * respect backoff/RPC health, and are cleaned up on unmount.
 *
 * Also fires the callback on tab refocus / visibility change (cooldown-throttled)
 * unless refreshOnVisibility is false.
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