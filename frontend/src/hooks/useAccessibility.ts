import { useState, useCallback, useEffect } from "react";
import { storage, STORAGE_KEYS } from "../services/storage";

export interface AccessibilityPreferences {
  /** Whether screen reader announcements are enabled. */
  announcementsEnabled: boolean;
  /** Whether reduced motion is preferred. */
  reducedMotion: boolean;
}

const DEFAULT_PREFERENCES: AccessibilityPreferences = {
  announcementsEnabled: true,
  reducedMotion: false,
};

/**
 * useAccessibility - Provides an ARIA live region announcer and persists
 * accessibility preferences through the typed, versioned storage helper.
 *
 * Useful for screen reader feedback (e.g., form validation, action success).
 * Calling `announce(message)` updates `announcement` which can be rendered in
 * an element like `<div aria-live="polite">{announcement}</div>`.
 *
 * @returns {Object} Accessibility announcement API
 * @returns {string} returns.announcement - Latest message to announce
 * @returns {(message: string) => void} returns.announce - Triggers an announcement
 * @returns {AccessibilityPreferences} returns.preferences - Current preferences
 * @returns {(prefs: Partial<AccessibilityPreferences>) => void} returns.setPreferences - Updates and persists preferences
 *
 * @sideEffects
 * - Updates React state and schedules a `requestAnimationFrame`.
 * - Reads/writes accessibility preferences via the storage helper.
 * - Updates React state (`announcement`) via `setAnnouncement`.
 * - Schedules a `requestAnimationFrame` callback to set the message after
 *   clearing it, so repeated identical messages re-trigger screen readers.
 *
 * @example
 * const { announcement, announce } = useAccessibility();
 *
 * return (
 *   <>
 *     <div aria-live="polite">{announcement}</div>
 *     <button onClick={() => announce("Saved!")}>Save</button>
 *   </>
 * );
 */
export function useAccessibility() {
  const [announcement, setAnnouncement] = useState("");
  const [preferences, setPreferencesState] = useState<AccessibilityPreferences>(
    () => {
      const stored = storage.get<Partial<AccessibilityPreferences>>(
        STORAGE_KEYS.ACCESSIBILITY_PREFERENCES,
        {}
      );
      return { ...DEFAULT_PREFERENCES, ...(stored ?? {}) };
    }
  );

  useEffect(() => {
    storage.set(STORAGE_KEYS.ACCESSIBILITY_PREFERENCES, preferences);
  }, [preferences]);

  const announce = useCallback(
    (message: string) => {
      if (!preferences.announcementsEnabled) {
        return;
      }
      // Clear first so the same message re-triggers screen readers
      setAnnouncement("");
      requestAnimationFrame(() => setAnnouncement(message));
    },
    [preferences.announcementsEnabled]
  );

  const setPreferences = useCallback(
    (updates: Partial<AccessibilityPreferences>) => {
      setPreferencesState((prev) => ({ ...prev, ...updates }));
    },
    []
  );

  return { announcement, announce, preferences, setPreferences };
  return { announcement, announce };
}