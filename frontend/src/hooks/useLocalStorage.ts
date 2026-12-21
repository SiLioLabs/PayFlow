/**
 * useLocalStorage - Persists React state in localStorage with JSON serialization.
 *
 * A drop-in replacement for `useState` that syncs to the browser's localStorage.
 * Falls back to `initialValue` if the stored value is missing or cannot be parsed.
 *
 * The setter returns `true` on success and `false` on failure. On failure the
 * in-memory state is NOT updated, so the UI never shows unpersisted data as
 * saved. Quota errors (`QuotaExceededError`) and other storage failures are
 * surfaced through the boolean return.
 *
 * @template T - Type of the stored value (must be JSON-serializable)
 * @param {string} key - localStorage key under which the value is stored
 * @param {T} initialValue - Default value used when no stored value exists
 * @returns {[T, (value: T) => boolean]} State tuple mirroring `useState`:
 *   the current value and a setter that returns `true` when the value was
 *   serialized and persisted, or `false` otherwise.
 *
 * @remarks
 * Side effects:
 * - Reads `window.localStorage.getItem(key)` once on mount (lazy initializer)
 *   and JSON-parses it; falls back to `initialValue` on missing/invalid data.
 * - On each setter call, JSON-serializes the value and writes it to
 *   `window.localStorage.setItem(key, ...)` before updating React state.
 * - Never throws: serialization and storage errors are reported via the
 *   setter's boolean return value.
 *
 * @example
 * const [theme, setTheme] = useLocalStorage<"dark" | "light">("flowpay_theme", "dark");
 *
 * return (
 *   <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
 *     Toggle Theme
 *   </button>
 * );
 */
import { useState } from "react";
import { storage } from "../services/storage";

export function useLocalStorage<T>(key: string, initialValue: T) {
  const [storedValue, setStoredValue] = useState<T>(() =>
    storage.get<T>(key, initialValue),
  );

  const setValue = (value: T): boolean => {
    // Write to storage BEFORE updating React state. If storage rejects the
    // write (quota exceeded, private mode, unavailable storage, etc.) we bail
    // out without lying to the UI about what was persisted.
    if (!storage.set<T>(key, value)) {
      return false;
    }

    setStoredValue(value);
    return true;
  };

  return [storedValue, setValue] as const;
}