/**
 * rpcCache.ts — RPC deduplication and short-lived TTL cache with LRU eviction.
 *
 * Solves parallel HTTP fan-out and excess memory pressure on 4 GB RAM devices by:
 *   1. Collapsing concurrent calls with the same key into one in-flight Promise.
 *   2. Returning cached results for sequential reads within the TTL window.
 *   3. Capping the cache at MAX_CACHE_SIZE entries via LRU eviction.
 *
 * Cache keys are scoped by the active RPC endpoint (#1067) so a response
 * fetched from one endpoint is never served to a caller on another endpoint.
 */

import { CUSTOM_RPC_URL_KEY } from "../constants";

// ── Constants ─────────────────────────────────────────────────────────────────

/** Default TTL for cached responses (milliseconds). */
export const DEFAULT_TTL_MS = 5_000;

/**
 * Long-lived TTL for contract metadata such as the contract version
 * (milliseconds).  Contract versions change only on redeploy, so caching them
 * for an hour avoids refetching on every connect while still picking up a
 * redeploy eventually.
 */
export const CONTRACT_VERSION_TTL_MS = 60 * 60 * 1_000;

/** Maximum number of entries kept in the LRU cache. */
const MAX_CACHE_SIZE = 100;

/** Sentinel used when no custom endpoint is configured. */
const DEFAULT_ENDPOINT = "__default__";

// ── Endpoint resolution ───────────────────────────────────────────────────────

/**
 * Return a stable identifier for the currently-active RPC endpoint.
 *
 * Reads the same localStorage key that `RpcHealthContext` writes to, so the
 * cache key changes the instant the user switches endpoints. Falls back to a
 * sentinel when running without a window (SSR/tests) or when localStorage
 * is unavailable.
 */
export function getActiveEndpointId(): string {
  if (typeof window === "undefined") return DEFAULT_ENDPOINT;
  try {
    const stored = window.localStorage.getItem(CUSTOM_RPC_URL_KEY);
    if (!stored) return DEFAULT_ENDPOINT;
    const parsed = JSON.parse(stored);
    return typeof parsed === "string" && parsed.length > 0 ? parsed : DEFAULT_ENDPOINT;
  } catch {
    return DEFAULT_ENDPOINT;
  }
}

/** Compose the final cache key: `<endpoint>|<caller-key>`. */
function scopedKey(key: string): string {
  return `${getActiveEndpointId()}|${key}`;
}

// ── Internal data structures ──────────────────────────────────────────────────

interface CacheEntry<T> {
  value: T;
  expiresAt: number; // Date.now() + ttlMs
  updatedAt: number; // Date.now()
}

/**
 * LRU cache backed by a Map.
 * Map insertion order == access order because we delete-and-re-insert on every
 * read, so the oldest (least-recently-used) key is always Map.keys().next().
 */
const cache = new Map<string, CacheEntry<unknown>>();

/**
 * In-flight request registry: maps a cache key to the Promise currently
 * resolving it.  Entries are removed once the Promise settles.
 */
const inFlight = new Map<string, Promise<unknown>>();

// ── LRU helpers ───────────────────────────────────────────────────────────────

/**
 * Retrieve a cache entry and promote it to "most-recently-used" by
 * reinserting it at the tail of the Map.
 */
function lruGet<T>(key: string): CacheEntry<T> | undefined {
  const entry = cache.get(key) as CacheEntry<T> | undefined;
  if (entry !== undefined) {
    // Re-insert at tail to mark as most-recently used.
    cache.delete(key);
    cache.set(key, entry as CacheEntry<unknown>);
  }
  return entry;
}

/**
 * Insert a new entry, evicting the least-recently-used entry when the cache
 * is at capacity.
 */
function lruSet<T>(key: string, entry: CacheEntry<T>): void {
  if (cache.has(key)) {
    cache.delete(key); // Remove old position so it lands at the tail.
  } else if (cache.size >= MAX_CACHE_SIZE) {
    // Evict the head (oldest / least-recently-used) entry.
    const lruKey = cache.keys().next().value;
    if (lruKey !== undefined) {
      cache.delete(lruKey);
    }
  }
  cache.set(key, entry as CacheEntry<unknown>);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Wraps an async factory function `fn` with:
 *   - **Endpoint-scoped keys**: entries are isolated per active RPC endpoint.
 *   - **In-flight deduplication**: concurrent calls sharing the same key
 *     receive the same Promise without invoking `fn` more than once.
 *   - **TTL caching**: successful results are cached for `ttlMs` milliseconds
 *     (default 5 s).  Reads within that window never call `fn`.
 *   - **LRU eviction**: the cache never grows beyond 100 entries.
 *
 * @param key   Unique string that identifies this request (include all
 *              arguments that affect the result, e.g. `"getSubscription:GABC…"`).
 *              The active RPC endpoint is prepended automatically.
 * @param fn    Zero-argument async factory that performs the actual network call.
 * @param ttlMs How long (ms) a successful result should be cached.
 *              Defaults to {@link DEFAULT_TTL_MS} (5 000 ms).
 */
export function dedupedCall<T>(
  key: string,
  fn: () => Promise<T>,
  ttlMs: number = DEFAULT_TTL_MS
): Promise<T> {
  const scoped = scopedKey(key);

  // 1. Cache hit — return without touching the network.
  const cached = lruGet<T>(scoped);
  if (cached !== undefined && Date.now() < cached.expiresAt) {
    return Promise.resolve(cached.value);
  }

  // 2. In-flight deduplication — join the existing Promise.
  const existing = inFlight.get(scoped) as Promise<T> | undefined;
  if (existing !== undefined) {
    return existing;
  }

  // 3. Cold call — invoke `fn`, register in-flight, populate cache on success.
  const promise: Promise<T> = fn().then(
    (value) => {
      inFlight.delete(scoped);
      lruSet<T>(scoped, {
        value,
        expiresAt: Date.now() + ttlMs,
        updatedAt: Date.now(),
      });
      return value;
    },
    (err: unknown) => {
      inFlight.delete(scoped);
      throw err;
    }
  );

  inFlight.set(scoped, promise as Promise<unknown>);
  return promise;
}

/**
 * Synchronously store a value in the cache with an explicit TTL.
 *
 * Useful for long-lived metadata (e.g. contract versions) that is fetched
 * outside of `dedupedCall` but should still be endpoint-scoped and invalidated
 * by {@link clearCache}.
 */
export function setCachedValue<T>(
  key: string,
  value: T,
  ttlMs: number = DEFAULT_TTL_MS
): void {
  const now = Date.now();
  lruSet<T>(scopedKey(key), {
    value,
    expiresAt: now + ttlMs,
    updatedAt: now,
  });
}

/**
 * Synchronously read a cached value, returning `undefined` when the key is
 * absent or its TTL has elapsed.  Expired entries are evicted on read.
 */
export function getCachedValue<T>(key: string): T | undefined {
  const scoped = scopedKey(key);
  const entry = lruGet<T>(scoped);
  if (entry === undefined) return undefined;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(scoped);
    return undefined;
  }
  return entry.value;
}

/**
 * Clear all cached entries and any in-flight requests.
 *
 * Call this when the active RPC endpoint changes so responses fetched from
 * the previous endpoint cannot be served to callers on the new one.
 */
export function clearCache(): void {
  cache.clear();
  inFlight.clear();
}

/**
 * Returns the timestamp (ms) of the last successful fetch for a given key,
 * or null if the key is not in the cache.
 *
 * Note: the lookup uses the caller-supplied key, not the endpoint-scoped key.
 * If multiple endpoints are active in the same tab, only the currently-active
 * endpoint's entry will match.
 */
export function getCacheUpdatedAt(key: string): number | null {
  const entry = cache.get(scopedKey(key));
  return entry ? entry.updatedAt : null;
}

// ── Test helpers ──────────────────────────────────────────────────────────────

/** Clear all cache entries and in-flight requests.  Intended for tests only. */
export function _clearCacheForTesting(): void {
  clearCache();
}