import "@testing-library/jest-dom";
import { afterEach, vi } from "vitest";
import { afterEach, beforeEach, vi } from "vitest";

// Mock window.matchMedia for responsive hooks.
// Using mockImplementation (not mockReturnValue) so the mock factory survives
// vi.clearAllMocks() — clearAllMocks resets call history but not the
// implementation set via mockImplementation.
const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: vi.fn(),
  removeListener: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

if (typeof window !== "undefined") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: matchMediaMock,
  });
}

// Shared cleanup for wallet adapter contract tests.
// Adapters read their provider from `window` (e.g. window.freighterApi,
// window.xBull, window.albedo, window.rabet, window.lobstr, window.hana,
// window.walletConnect). Contract tests install a mock provider on `window`
// and must not leak it into subsequent tests, so we remove any wallet-related
// globals after each test.
const WALLET_GLOBAL_KEYS = [
  "freighterApi",
  "freighter",
  "xBull",
  "xBullSDK",
  "albedo",
  "rabet",
  "lobstr",
  "hana",
  "walletConnect",
  "walletConnectProvider",
  "stellar",
] as const;

afterEach(() => {
  if (typeof window === "undefined") return;

  for (const key of WALLET_GLOBAL_KEYS) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any)[key];
    } catch {
      // Some globals may be non-configurable; fall back to undefined.
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any)[key] = undefined;
      } catch {
        // Ignore: nothing else we can do for a locked-down global.
      }
// ---------------------------------------------------------------------------
// localStorage mock
// ---------------------------------------------------------------------------
// jsdom provides a real localStorage, but its behaviour is not always
// consistent across environments (and it cannot easily simulate quota errors
// or unavailable storage). We install a deterministic in-memory Storage
// implementation so tests can rely on a clean slate and can exercise the
// storage helper's failure paths.

type StorageFailureMode = "none" | "unavailable" | "quota";

let storageFailureMode: StorageFailureMode = "none";

const createMemoryStorage = (): Storage => {
  let store: Record<string, string> = {};

  const assertAvailable = () => {
    if (storageFailureMode === "unavailable") {
      throw new DOMException(
        "The operation is insecure.",
        "SecurityError",
      );
    }
  };

  const assertQuota = () => {
    if (storageFailureMode === "quota") {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError",
      );
    }
  };

  const storage: Storage = {
    get length() {
      assertAvailable();
      return Object.keys(store).length;
    },
    clear() {
      assertAvailable();
      store = {};
    },
    getItem(key: string) {
      assertAvailable();
      return Object.prototype.hasOwnProperty.call(store, key)
        ? store[key]
        : null;
    },
    key(index: number) {
      assertAvailable();
      const keys = Object.keys(store);
      return index >= 0 && index < keys.length ? keys[index] : null;
    },
    removeItem(key: string) {
      assertAvailable();
      delete store[key];
    },
    setItem(key: string, value: string) {
      assertAvailable();
      assertQuota();
      store[key] = String(value);
    },
  };

  return storage;
};

const memoryStorage = createMemoryStorage();

const installLocalStorage = () => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    writable: true,
    value: memoryStorage,
  });
};

if (typeof window !== "undefined") {
  installLocalStorage();
}

/**
 * Test helpers for exercising storage failure paths.
 *
 * Usage:
 *   setStorageFailureMode("quota");   // setItem throws QuotaExceededError
 *   setStorageFailureMode("unavailable"); // every access throws SecurityError
 *   setStorageFailureMode("none");    // restore normal behaviour
 */
export const setStorageFailureMode = (mode: StorageFailureMode) => {
  storageFailureMode = mode;
};

export const resetStorageFailureMode = () => {
  storageFailureMode = "none";
};

beforeEach(() => {
  storageFailureMode = "none";
  if (typeof window !== "undefined") {
    installLocalStorage();
    try {
      memoryStorage.clear();
    } catch {
      // Ignore: storage may be intentionally unavailable in some tests.
    }
  }
});

afterEach(() => {
  storageFailureMode = "none";
  if (typeof window !== "undefined") {
    installLocalStorage();
    try {
      memoryStorage.clear();
    } catch {
      // Ignore.
    }
  }
});