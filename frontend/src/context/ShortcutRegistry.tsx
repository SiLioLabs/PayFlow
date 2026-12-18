import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
  useId,
} from "react";
import { KeyboardShortcut } from "../hooks/useKeyboardShortcuts";
import { storage } from "../services/storage";

interface ShortcutRegistryContextType {
  registerShortcuts: (id: string, shortcuts: KeyboardShortcut[]) => void;
  unregisterShortcuts: (id: string) => void;
  shortcuts: KeyboardShortcut[];
  isModalActive: () => boolean;
}

export const ShortcutRegistryContext = createContext<ShortcutRegistryContextType | undefined>(
  undefined
);

export function ShortcutRegistryProvider({ children }: { children: React.ReactNode }) {
  const [registry, setRegistry] = useState<Record<string, KeyboardShortcut[]>>(() => {
    const persisted = storage.get<Record<string, KeyboardShortcut[]>>("shortcutRegistry");
    return persisted && typeof persisted === "object" ? persisted : {};
  });

  useEffect(() => {
    storage.set("shortcutRegistry", registry);
  }, [registry]);

  const registerShortcuts = useCallback((id: string, newShortcuts: KeyboardShortcut[]) => {
    setRegistry((prev) => ({
      ...prev,
      [id]: newShortcuts,
    }));
  }, []);

  const unregisterShortcuts = useCallback((id: string) => {
    setRegistry((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  }, []);

  // Compute and deduplicate shortcuts by key
  const shortcuts = useMemo(() => {
    const map = new Map<string, KeyboardShortcut>();
    Object.values(registry).forEach((shortcutsGroup) => {
      shortcutsGroup.forEach((shortcut) => {
        map.set(shortcut.key.toLowerCase(), shortcut);
      });
    });
    return Array.from(map.values());
  }, [registry]);

  const isModalActive = useCallback(
    () => document.querySelector('[role="dialog"][aria-modal="true"]') !== null,
    []
  );

  const value = useMemo(
    () => ({
      registerShortcuts,
      unregisterShortcuts,
      shortcuts,
      isModalActive,
    }),
    [registerShortcuts, unregisterShortcuts, shortcuts, isModalActive]
  );

  return (
    <ShortcutRegistryContext.Provider value={value}>{children}</ShortcutRegistryContext.Provider>
  );
}

/**
 * Hook to dynamically register keyboard shortcuts inside a component.
 */
export function useRegisterShortcuts(shortcuts: KeyboardShortcut[]) {
  const context = useContext(ShortcutRegistryContext);
  const id = useId();
  const registerShortcuts = context?.registerShortcuts;
  const unregisterShortcuts = context?.unregisterShortcuts;

  useEffect(() => {
    if (!registerShortcuts || !unregisterShortcuts) return;
    registerShortcuts(id, shortcuts);
    return () => {
      unregisterShortcuts(id);
    };
  }, [id, shortcuts, registerShortcuts, unregisterShortcuts]);
}