import { useEffect, useContext } from "react";
import { ShortcutRegistryContext } from "../context/ShortcutRegistry";

export interface KeyboardShortcut {
  key: string;
  description: string;
  action: () => void;
}

interface UseKeyboardShortcutsOptions {
  enabled?: boolean;
  shortcuts?: KeyboardShortcut[];
}

/**
 * Registers global keyboard shortcuts for navigation and actions.
 *
 * Reads the shared shortcut registry from `ShortcutRegistryContext` when
 * available, falling back to the `shortcuts` option otherwise. Key presses are
 * matched case-insensitively against each shortcut's `key` and the matching
 * action is invoked with `preventDefault()` applied.
 *
 * Side effects:
 * - Subscribes to the `ShortcutRegistryContext` (re-renders when it changes).
 * - Attaches a `keydown` listener to `window` while enabled and removes it on
 *   unmount or when dependencies change.
 * - Ignores key events originating from text inputs, textareas, selects,
 *   contenteditable elements, and while a modal is active.
 *
 * @param options - Optional configuration.
 * @param options.enabled - Whether shortcuts are active; defaults to `true`.
 * @param options.shortcuts - Shortcuts to use when no registry context is
 *   provided; defaults to an empty array.
 * @returns The active list of `KeyboardShortcut` entries, useful for rendering
 *   a help/documentation panel.
 *
 * @example
 * ```tsx
 * const shortcuts = useKeyboardShortcuts({
 *   shortcuts: [
 *     { key: "g", description: "Go to dashboard", action: () => navigate("/") },
 *   ],
 * });
 * ```
 */
export function useKeyboardShortcuts(options?: UseKeyboardShortcutsOptions): KeyboardShortcut[] {
  const enabled = options?.enabled !== false;
  const context = useContext(ShortcutRegistryContext);

  const shortcuts = context ? context.shortcuts : (options?.shortcuts ?? []);

  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (
        context?.isModalActive() ||
        (target instanceof Element &&
          (target.closest(
            'input, textarea, select, [role="textbox"], [role="combobox"], [contenteditable]'
          ) !== null ||
            (target as HTMLElement).isContentEditable))
      ) {
        return;
      }

      // Find and execute matching shortcut
      const shortcut = shortcuts.find((s) => s.key.toLowerCase() === event.key.toLowerCase());

      if (shortcut) {
        event.preventDefault();
        shortcut.action();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [context, enabled, shortcuts]);

  return shortcuts;
}
