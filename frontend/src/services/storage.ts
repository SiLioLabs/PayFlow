/**
 * Typed, versioned localStorage helper.
 *
 * All `localStorage` access in the frontend must go through this module.
 * Keys are namespaced with the `payflow:v1:` prefix and values are stored
 * inside a versioned envelope `{ v, data }`.
 *
 * Key registry (see STORAGE_KEYS below):
 *   theme                - UI theme preference ('light' | 'dark' | 'system')
 *   walletPk             - Connected wallet public key
 *   walletId             - Connected wallet provider id
 *   amountUnit           - Preferred amount display unit
 *   txQueue              - Pending transaction queue (see services/txQueue.ts)
 *   txPanelOpen          - Whether the transaction panel is open
 *   addressBook          - Saved addresses
 *   rpcUrl               - Custom RPC endpoint URL
 *   notificationPrefs    - Notification preferences
 *   locale               - UI locale
 *   shortcuts            - Keyboard shortcut overrides
 *   accessibility        - Accessibility preferences
 *   dirtyPreroute        - Unsaved preroute form state
 *   recentSearches       - Recent search queries
 *   onboardingComplete   - Whether onboarding has been completed
 *   lastVisitedRoute     - Last visited route path
 *   customTokens         - User-added token list
 *   networkId            - Selected network id
 *   sidebarCollapsed     - Sidebar collapsed state
 *   tablePageSize        - Preferred table page size
 *
 * Legacy (unversioned) keys are migrated on first read/write.
 */

export const STORAGE_PREFIX = 'payflow:v1:';
export const STORAGE_VERSION = 1;

export const STORAGE_KEYS = {
  theme: 'theme',
  walletPk: 'wallet.pk',
  walletId: 'wallet.id',
  amountUnit: 'amount.unit',
  txQueue: 'tx.queue',
  txPanelOpen: 'tx.panel.open',
  addressBook: 'address.book',
  rpcUrl: 'rpc.url',
  notificationPrefs: 'notification.prefs',
  locale: 'locale',
  shortcuts: 'shortcuts',
  accessibility: 'accessibility',
  dirtyPreroute: 'preroute.dirty',
  recentSearches: 'recent.searches',
  onboardingComplete: 'onboarding.complete',
  lastVisitedRoute: 'route.last',
  customTokens: 'tokens.custom',
  networkId: 'network.id',
  sidebarCollapsed: 'sidebar.collapsed',
  tablePageSize: 'table.pageSize',
} as const;

export type StorageKeyName = keyof typeof STORAGE_KEYS;
export type StorageKey = (typeof STORAGE_KEYS)[StorageKeyName];

/**
 * Legacy unversioned key names mapped to their namespaced equivalents.
 * Used to migrate data written before the versioned helper existed.
 */
const LEGACY_KEY_MAP: Record<string, StorageKey> = {
  theme: STORAGE_KEYS.theme,
  walletPk: STORAGE_KEYS.walletPk,
  wallet_pk: STORAGE_KEYS.walletPk,
  walletId: STORAGE_KEYS.walletId,
  wallet_id: STORAGE_KEYS.walletId,
  amountUnit: STORAGE_KEYS.amountUnit,
  amount_unit: STORAGE_KEYS.amountUnit,
  txQueue: STORAGE_KEYS.txQueue,
  tx_queue: STORAGE_KEYS.txQueue,
  txPanelOpen: STORAGE_KEYS.txPanelOpen,
  tx_panel_open: STORAGE_KEYS.txPanelOpen,
  addressBook: STORAGE_KEYS.addressBook,
  address_book: STORAGE_KEYS.addressBook,
  rpcUrl: STORAGE_KEYS.rpcUrl,
  rpc_url: STORAGE_KEYS.rpcUrl,
  notificationPrefs: STORAGE_KEYS.notificationPrefs,
  notification_prefs: STORAGE_KEYS.notificationPrefs,
  locale: STORAGE_KEYS.locale,
  shortcuts: STORAGE_KEYS.shortcuts,
  accessibility: STORAGE_KEYS.accessibility,
  dirtyPreroute: STORAGE_KEYS.dirtyPreroute,
  dirty_preroute: STORAGE_KEYS.dirtyPreroute,
  recentSearches: STORAGE_KEYS.recentSearches,
  recent_searches: STORAGE_KEYS.recentSearches,
  onboardingComplete: STORAGE_KEYS.onboardingComplete,
  onboarding_complete: STORAGE_KEYS.onboardingComplete,
  lastVisitedRoute: STORAGE_KEYS.lastVisitedRoute,
  last_visited_route: STORAGE_KEYS.lastVisitedRoute,
  customTokens: STORAGE_KEYS.customTokens,
  custom_tokens: STORAGE_KEYS.customTokens,
  networkId: STORAGE_KEYS.networkId,
  network_id: STORAGE_KEYS.networkId,
  sidebarCollapsed: STORAGE_KEYS.sidebarCollapsed,
  sidebar_collapsed: STORAGE_KEYS.sidebarCollapsed,
  tablePageSize: STORAGE_KEYS.tablePageSize,
  table_page_size: STORAGE_KEYS.tablePageSize,
};

export interface StorageEnvelope<T> {
  v: number;
  data: T;
}

export type StorageErrorKind = 'quota' | 'unavailable' | 'parse' | 'unknown';

export class StorageError extends Error {
  readonly kind: StorageErrorKind;
  readonly key?: string;

  constructor(kind: StorageErrorKind, message: string, key?: string) {
    super(message);
    this.name = 'StorageError';
    this.kind = kind;
    this.key = key;
  }
}

export interface StorageChangeEvent<T = unknown> {
  key: StorageKey;
  value: T | null;
  source: 'local' | 'remote';
}

type Listener<T = unknown> = (event: StorageChangeEvent<T>) => void;

const listeners = new Map<StorageKey, Set<Listener>>();
let storageAvailableCache: boolean | null = null;

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

/**
 * Returns true if localStorage is usable (not blocked by private mode or
 * security settings). Result is cached after the first probe.
 */
export function isStorageAvailable(): boolean {
  if (storageAvailableCache !== null) {
    return storageAvailableCache;
  }
  const storage = getStorage();
  if (!storage) {
    storageAvailableCache = false;
    return false;
  }
  try {
    const probeKey = `${STORAGE_PREFIX}__probe__`;
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    storageAvailableCache = true;
  } catch {
    storageAvailableCache = false;
  }
  return storageAvailableCache;
}

/** Reset the cached availability probe (useful for tests). */
export function resetStorageAvailabilityCache(): void {
  storageAvailableCache = null;
}

export function toStorageKey(key: StorageKeyName | StorageKey): StorageKey {
  if ((key as StorageKeyName) in STORAGE_KEYS) {
    return STORAGE_KEYS[key as StorageKeyName];
  }
  return key as StorageKey;
}

export function fullKey(key: StorageKeyName | StorageKey): string {
  return `${STORAGE_PREFIX}${toStorageKey(key)}`;
}

function isEnvelope(value: unknown): value is StorageEnvelope<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'v' in value &&
    'data' in value &&
    typeof (value as StorageEnvelope<unknown>).v === 'number'
  );
}

function parseRaw<T>(raw: string | null, key: StorageKey): T | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isEnvelope(parsed)) {
      if (parsed.v !== STORAGE_VERSION) {
        // Unknown future/older envelope version: treat as corrupt.
        return null;
      }
      return parsed.data as T;
    }
    // Legacy unversioned value: accept as-is.
    return parsed as T;
  } catch {
    // Corrupt JSON: fall back to null.
    return null;
  }
}

function migrateLegacyKey(key: StorageKey): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const namespaced = fullKey(key);
    if (storage.getItem(namespaced) !== null) return;

    for (const [legacyName, mapped] of Object.entries(LEGACY_KEY_MAP)) {
      if (mapped !== key) continue;
      const legacyRaw = storage.getItem(legacyName);
      if (legacyRaw === null) continue;

      const value = parseRaw<unknown>(legacyRaw, key);
      if (value !== null) {
        const envelope: StorageEnvelope<unknown> = {
          v: STORAGE_VERSION,
          data: value,
        };
        storage.setItem(namespaced, JSON.stringify(envelope));
      }
      storage.removeItem(legacyName);
      break;
    }
  } catch {
    // Migration is best-effort; ignore failures.
  }
}

function notify<T>(key: StorageKey, value: T | null, source: 'local' | 'remote'): void {
  const set = listeners.get(key);
  if (!set) return;
  const event: StorageChangeEvent<T> = { key, value, source };
  set.forEach((listener) => {
    try {
      (listener as Listener<T>)(event);
    } catch {
      // Listener errors must not break storage operations.
    }
  });
}

/**
 * Read a value from storage. Returns `fallback` when the key is missing,
 * storage is unavailable, or the stored JSON is corrupt.
 */
export function getItem<T>(
  key: StorageKeyName | StorageKey,
  fallback: T | null = null,
): T | null {
  const resolved = toStorageKey(key);
  const storage = getStorage();
  if (!storage) return fallback;

  try {
    migrateLegacyKey(resolved);
    const raw = storage.getItem(fullKey(resolved));
    const value = parseRaw<T>(raw, resolved);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

/**
 * Write a value to storage inside a versioned envelope.
 * Returns true on success, false when storage is unavailable or quota is
 * exceeded.
 */
export function setItem<T>(key: StorageKeyName | StorageKey, value: T): boolean {
  const resolved = toStorageKey(key);
  const storage = getStorage();
  if (!storage) return false;

  const envelope: StorageEnvelope<T> = { v: STORAGE_VERSION, data: value };
  try {
    storage.setItem(fullKey(resolved), JSON.stringify(envelope));
    notify(resolved, value, 'local');
    return true;
  } catch (err) {
    if (isQuotaError(err)) {
      // Attempt to free space by removing legacy keys, then retry once.
      try {
        pruneLegacyKeys();
        storage.setItem(fullKey(resolved), JSON.stringify(envelope));
        notify(resolved, value, 'local');
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

/**
 * Remove a single key. Returns true if the operation succeeded (or storage
 * was unavailable, in which case there is nothing to remove).
 */
export function removeItem(key: StorageKeyName | StorageKey): boolean {
  const resolved = toStorageKey(key);
  const storage = getStorage();
  if (!storage) return false;

  try {
    storage.removeItem(fullKey(resolved));
    notify(resolved, null, 'local');
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove every namespaced key managed by this helper. Leaves unrelated
 * application keys untouched.
 */
export function clear(): boolean {
  const storage = getStorage();
  if (!storage) return false;

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => storage.removeItem(k));
    Object.values(STORAGE_KEYS).forEach((k) => notify(k, null, 'local'));
    return true;
  } catch {
    return false;
  }
}

function pruneLegacyKeys(): void {
  const storage = getStorage();
  if (!storage) return;
  const legacyNames = Object.keys(LEGACY_KEY_MAP);
  legacyNames.forEach((name) => {
    try {
      if (storage.getItem(name) !== null) {
        storage.removeItem(name);
      }
    } catch {
      // ignore
    }
  });
}

/**
 * Subscribe to changes for a key. Fires for both in-tab writes (via this
 * helper) and cross-tab writes (via the `storage` event).
 * Returns an unsubscribe function.
 */
export function subscribe<T = unknown>(
  key: StorageKeyName | StorageKey,
  listener: Listener<T>,
): () => void {
  const resolved = toStorageKey(key);
  let set = listeners.get(resolved);
  if (!set) {
    set = new Set();
    listeners.set(resolved, set);
  }
  set.add(listener as Listener);

  return () => {
    const current = listeners.get(resolved);
    if (!current) return;
    current.delete(listener as Listener);
    if (current.size === 0) {
      listeners.delete(resolved);
    }
  };
}

/**
 * Install a cross-tab `storage` event listener that forwards changes to
 * subscribers. Call once at app startup. Returns a cleanup function.
 */
export function initStorageSync(): () => void {
  if (typeof window === 'undefined') return () => {};

  const handler = (event: StorageEvent) => {
    if (!event.key || !event.key.startsWith(STORAGE_PREFIX)) return;
    const shortKey = event.key.slice(STORAGE_PREFIX.length) as StorageKey;
    const value = parseRaw<unknown>(event.newValue, shortKey);
    notify(shortKey, value, 'remote');
  };

  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

/**
 * Convenience helper for reading with a required default.
 */
export function getItemOr<T>(key: StorageKeyName | StorageKey, fallback: T): T {
  const value = getItem<T>(key, fallback);
  return value === null ? fallback : value;
}

export const storage = {
  getItem,
  getItemOr,
  setItem,
  removeItem,
  clear,
  subscribe,
  isAvailable: isStorageAvailable,
  initSync: initStorageSync,
  keys: STORAGE_KEYS,
  prefix: STORAGE_PREFIX,
  version: STORAGE_VERSION,
};

export default storage;