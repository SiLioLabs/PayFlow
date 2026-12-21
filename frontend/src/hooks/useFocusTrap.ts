import { useEffect, useRef } from "react";

const FOCUSABLE_SELECTORS = [
  "button:not(:disabled)",
  "[href]",
  "input:not(:disabled)",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "audio[controls]",
  "video[controls]",
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function getFocusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS)).filter(
    (element) => !element.matches(":disabled")
  );
}

/**
 * Traps keyboard focus within a container element while active, cycling
 * Tab/Shift+Tab navigation between the container's focusable children and
 * optionally invoking a callback when Escape is pressed.
 *
 * @param ref - Ref object pointing to the container element whose focusable
 *   descendants should be trapped.
 * @param active - Whether the focus trap is currently enabled. When it flips
 *   from `true` to `false` (or the component unmounts), focus is restored.
 * @param onEscape - Optional callback invoked when the Escape key is pressed
 *   while the trap is active.
 * @returns `void`. This hook does not return a value.
 *
 * @remarks
 * Side effects:
 * - Focuses the first focusable element inside the container when activated.
 * - Adds a `keydown` listener on `window` to handle Tab/Shift+Tab wrapping and
 *   Escape handling.
 * - On deactivation or unmount, removes the listener and restores focus to the
 *   element that was focused before the trap became active.
 *
 * @example
 * ```tsx
 * function Modal({ open, onClose }: { open: boolean; onClose: () => void }) {
 *   const dialogRef = useRef<HTMLDivElement>(null);
 *   useFocusTrap(dialogRef, open, onClose);
 *
 *   return (
 *     <div ref={dialogRef} role="dialog" aria-modal="true">
 *       <button>Close</button>
 *     </div>
 *   );
 * }
 * ```
 */
export function useFocusTrap(
  ref: React.RefObject<HTMLElement | null>,
  active: boolean,
  onEscape?: () => void
) {
  const previouslyFocusedElement = useRef<HTMLElement | null>(null);
  const onEscapeRef = useRef(onEscape);

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!active) return;

    // Cache the currently focused element to restore it later
    previouslyFocusedElement.current = document.activeElement as HTMLElement;

    const element = ref.current;
    if (!element) return;

    // Focus the first focusable element inside the ref container
    const focusableElements = getFocusableElements(element);
    if (focusableElements.length > 0) {
      focusableElements[0].focus();
    }

    function handleKeyDown(event: KeyboardEvent) {
      const container = ref.current;
      if (!container) return;

      if (event.key === "Escape") {
        if (onEscapeRef.current) {
          event.preventDefault();
          onEscapeRef.current();
        }
        return;
      }

      if (event.key !== "Tab") return;

      const currentFocusable = getFocusableElements(container);

      if (currentFocusable.length === 0) {
        event.preventDefault();
        return;
      }

      const firstElement = currentFocusable[0];
      const lastElement = currentFocusable[currentFocusable.length - 1];

      if (event.shiftKey) {
        // Shift + Tab: if on the first element, wrap around to the last element
        if (document.activeElement === firstElement) {
          lastElement.focus();
          event.preventDefault();
        }
      } else {
        // Tab: if on the last element, wrap around to the first element
        if (document.activeElement === lastElement) {
          firstElement.focus();
          event.preventDefault();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      // Restore focus to the triggering element when deactivated/unmounted
      if (previouslyFocusedElement.current) {
        previouslyFocusedElement.current.focus();
      }
    };
  }, [active, ref]);
}
