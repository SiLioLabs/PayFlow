/**
 * useVirtualList - Renders only the visible portion of a large list for performance.
 *
 * Calculates visible items, total scroll height, and scroll offset based on
 * container dimensions and item height. Supports overscan to reduce blank space
 * during fast scrolling.
 *
 * @template T
 * @param {T[]} items - The full list of items to virtualize
 * @param {number} itemHeight - Fixed height of each row in pixels
 * @param {number} containerHeight - Height of the scrollable container in pixels
 * @returns {Object} Virtual list calculations and event handlers
 * @returns {VirtualListItem<T>[]} returns.visibleItems - Items currently in the viewport (+ overscan)
 * @returns {number} returns.totalHeight - Total height of all items combined
 * @returns {number} returns.offsetY - CSS translateY offset for the visible slice
 * @returns {Function} returns.onScroll - Scroll event handler to attach to the container
 *
 * @example
 * const { visibleItems, totalHeight, offsetY, onScroll } = useVirtualList(
 *   items,
 *   itemHeight = 48,
 *   containerHeight = 600
 * );
 *
 * return (
 *   <div onScroll={onScroll} style={{ height: 600, overflow: "auto" }}>
 *     <div style={{ height: totalHeight, position: "relative" }}>
 *       <div style={{ transform: `translateY(${offsetY}px)` }}>
 *         {visibleItems.map(({ item, index }) => (
 *           <div key={index} style={{ height: 48 }}>{item}</div>
 *         ))}
 *       </div>
 *     </div>
 *   </div>
 * );
 */
import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from "react";

const OVERSCAN_ROWS = 3;

export interface VirtualListItem<T> {
  item: T;
  index: number;
}

interface VirtualListResult<T> {
  visibleItems: VirtualListItem<T>[];
  totalHeight: number;
  offsetY: number;
  onScroll: (event: UIEvent) => void;
  resetScroll: () => void;
  /** Number of rows currently rendered (visible + overscan). */
  visibleCount: number;
  /** Index of the first rendered row (including overscan). */
  startIndex: number;
  /** Index of the last rendered row (exclusive). */
  endIndex: number;
  /** Total number of rows in the list. */
  totalCount: number;
}

export function useVirtualList<T>(
  items: T[],
  itemHeight: number,
  containerHeight: number,
  containerRef?: React.RefObject<HTMLElement | null>
): VirtualListResult<T> {
  const [scrollTop, setScrollTop] = useState(0);
  const scrollElementRef = useRef<HTMLElement | null>(null);
  const containerRefRef = useRef(containerRef);
  containerRefRef.current = containerRef;

  const resetScroll = useCallback(() => {
    setScrollTop(0);
    if (scrollElementRef.current) {
      scrollElementRef.current.scrollTop = 0;
    }
    const external = containerRefRef.current?.current;
    if (external) {
      external.scrollTop = 0;
    }
  }, []);

  const onScroll = useCallback((event: UIEvent) => {
    const el = event.currentTarget as HTMLElement;
    scrollElementRef.current = el;
    setScrollTop(el.scrollTop);
  }, []);

  // Reset scrollTop (both internal state and actual scroll container element)
  // whenever the items array changes
  useEffect(() => {
    resetScroll();
  }, [items, resetScroll]);

  // Clamp stale scroll offsets when the list shrinks or the row height changes.
  useEffect(() => {
    const maxScrollTop = Math.max(items.length * itemHeight - containerHeight, 0);
    if (scrollTop > maxScrollTop) {
      setScrollTop(maxScrollTop);
      if (scrollElementRef.current) {
        scrollElementRef.current.scrollTop = maxScrollTop;
      }
      const external = containerRefRef.current?.current;
      if (external) {
        external.scrollTop = maxScrollTop;
      }
    }
  }, [containerHeight, itemHeight, items.length, scrollTop]);

  return useMemo(() => {
    const totalCount = items.length;
    const totalHeight = totalCount * itemHeight;

    if (totalCount === 0 || itemHeight <= 0 || containerHeight <= 0) {
      return {
        visibleItems: [],
        totalHeight,
        offsetY: 0,
        onScroll,
        resetScroll,
        visibleCount: 0,
        startIndex: 0,
        endIndex: 0,
        totalCount,
      };
    }

    const maxFirstVisibleIndex = Math.max(totalCount - 1, 0);
    const firstVisibleIndex = Math.min(Math.floor(scrollTop / itemHeight), maxFirstVisibleIndex);
    const visibleCount = Math.ceil(containerHeight / itemHeight);
    const startIndex = Math.max(firstVisibleIndex - OVERSCAN_ROWS, 0);
    const endIndex = Math.min(firstVisibleIndex + visibleCount + OVERSCAN_ROWS, totalCount);
    const visibleItems = items
      .slice(startIndex, endIndex)
      .map((item, offset) => ({ item, index: startIndex + offset }));

    return {
      visibleItems,
      totalHeight,
      offsetY: startIndex * itemHeight,
      onScroll,
      resetScroll,
      visibleCount: visibleItems.length,
      startIndex,
      endIndex,
      totalCount,
    };
  }, [containerHeight, itemHeight, items, onScroll, resetScroll, scrollTop]);
}
