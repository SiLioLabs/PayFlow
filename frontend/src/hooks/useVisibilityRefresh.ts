/**
 * useVisibilityRefresh — re-run a callback when the tab becomes visible or
 * the window regains focus, with a cooldown to prevent refresh storms.
 */
import { useEffect, useRef } from "react";

export const DEFAULT_VISIBILITY_COOLDOWN_MS = 5_000;

interface UseVisibilityRefreshOptions {
  cooldownMs?: number;
  enabled?: boolean;
}

/**
 * Re-runs a callback when the browser tab becomes visible again or the window
 * regains focus, throttled by a cooldown to prevent refresh storms.
 *
 * @param callback - Function invoked when the tab becomes visible or the
 *   window regains focus (subject to the cooldown).
 * @param options - Optional configuration.
 * @param options.cooldownMs - Minimum milliseconds between invocations.
 *   Defaults to `DEFAULT_VISIBILITY_COOLDOWN_MS` (5000).
 * @param options.enabled - Whether the listeners are active. Defaults to `true`.
 * @returns void
 * @sideEffects Registers `visibilitychange` listeners on `document` and
 *   `focus` listeners on `window` while enabled, removing them on cleanup.
 *   Invokes `callback` when triggered and the cooldown has elapsed.
 * @example
 * useVisibilityRefresh(() => refetch(), { cooldownMs: 10_000 });
 */
export function useVisibilityRefresh(
  callback: () => void,
  options: UseVisibilityRefreshOptions = {}
): void {
  const { cooldownMs = DEFAULT_VISIBILITY_COOLDOWN_MS, enabled = true } = options;

  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const lastRunRef = useRef<number>(-Infinity);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const trigger = () => {
      const now = Date.now();
      if (now - lastRunRef.current < cooldownMs) return;
      lastRunRef.current = now;
      callbackRef.current();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") trigger();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", trigger);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", trigger);
    };
  }, [cooldownMs, enabled]);
}