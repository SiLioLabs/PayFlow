/**
 * useResponsive - Tracks the viewport breakpoint for responsive layout decisions.
 *
 * Uses CSS media queries via `window.matchMedia` to detect mobile, tablet, and
 * desktop breakpoints. Updates on window resize events.
 *
 * @returns {Object} Responsive state
 * @returns {boolean} returns.isMobile - True when viewport is <= 639px
 * @returns {boolean} returns.isTablet - True when viewport is 640px–1023px
 * @returns {boolean} returns.isDesktop - True when viewport is >= 1024px
 *
 * @sideEffects
 * - Calls `window.matchMedia` for three media queries on mount and on every resize.
 * - Registers a `resize` event listener on `window` and removes it on unmount.
 * - Triggers a re-render whenever the matched breakpoint changes.
 *
 * @example
 * const { isMobile, isTablet, isDesktop } = useResponsive();
 */
import { useState, useEffect } from "react";

function safeMatchMedia(query: string): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    const result = window.matchMedia(query);
    return result ? result.matches : false;
  } catch {
    return false;
  }
}

export function useResponsive() {
  const getBreakpoints = () => ({
    isMobile: safeMatchMedia("(max-width: 639px)"),
    isTablet: safeMatchMedia("(min-width: 640px) and (max-width: 1023px)"),
    isDesktop: safeMatchMedia("(min-width: 1024px)"),
  });

  const [breakpoints, setBreakpoints] = useState(getBreakpoints);

  useEffect(() => {
    const handler = () => setBreakpoints(getBreakpoints());
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);

  return breakpoints;
}