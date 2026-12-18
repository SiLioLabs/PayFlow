import "@testing-library/jest-dom";
import { afterEach, vi } from "vitest";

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
    }
  }
});