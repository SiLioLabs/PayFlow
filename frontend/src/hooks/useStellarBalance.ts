/**
 * useStellarBalance - Fetches and caches a Stellar account's XLM (or token) balance.
 *
 * Maintains an in-memory and module-level cache to avoid redundant network calls.
 * Deduplicates concurrent requests for the same address (and token). Reports stale
 * state when the cached value exceeds `staleAfterMs`.
 *
 * @param {string} address - Stellar account public key to query
 * @param {number} [staleAfterMs=10000] - Cache freshness threshold in milliseconds
 * @param {string} [tokenId] - Optional token/asset identifier; when provided the
 *   token balance is fetched via `getTokenBalance` instead of the native XLM balance
 * @returns {Object} Balance state
 * @returns {string} returns.balance - Current balance as a string
 * @returns {boolean} returns.loading - True while a network request is in flight
 * @returns {boolean} returns.stale - True if cached data is older than `staleAfterMs`
 * @returns {string|null} returns.error - Error message if the fetch failed
 *
 * @sideEffects
 * - Reads and writes the module-level `cache` map keyed by address (or `address:tokenId`).
 * - Registers/removes entries in the module-level `inFlightRequests` map to deduplicate
 *   concurrent fetches for the same key.
 * - Performs network calls via `getBalance` (native XLM) or `getTokenBalance` (token).
 * - Triggers state updates on mount and whenever `address`, `staleAfterMs`, or `tokenId` change.
 *
 * @example
 * const { balance, loading, stale } = useStellarBalance(publicKey);
 *
 * return (
 *   <div>
 *     Balance: {loading ? "..." : `${balance} XLM`}
 *     {stale && <span> (updating...)</span>}
 *   </div>
 * );
 *
 * @example
 * // Fetch a specific token balance
 * const { balance } = useStellarBalance(publicKey, 10000, "USDC:GA5Z...");
 */
import { useState, useEffect, useRef } from "react";
import { getBalance, getTokenBalance } from "../stellar";

interface CacheEntry {
  balance: string;
  timestamp: number;
}

const cache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<string>>();

export interface UseStellarBalanceResult {
  balance: string;
  loading: boolean;
  stale: boolean;
  error: string | null;
}

export function useStellarBalance(
  address: string,
  staleAfterMs = 10000,
  tokenId?: string
): UseStellarBalanceResult {
  const cacheKey = tokenId ? `${address}:${tokenId}` : address;
  const minFetchIntervalMs = 5000;

  const lastKnownBalance = useRef<string>("0");

  const [state, setState] = useState<UseStellarBalanceResult>(() => {
    const cached = cache.get(cacheKey);
    if (cached) {
      lastKnownBalance.current = cached.balance;
      const isStale = Date.now() - cached.timestamp > staleAfterMs;
      return {
        balance: cached.balance,
        loading: isStale, // if stale, we consider it "loading" a fresh value
        stale: isStale,
        error: null,
      };
    }
    return {
      balance: "0",
      loading: true,
      stale: false,
      error: null,
    };
  });

  const [prevCacheKey, setPrevCacheKey] = useState(cacheKey);
  if (cacheKey !== prevCacheKey) {
    setPrevCacheKey(cacheKey);
    const cached = cache.get(cacheKey);
    if (cached) {
      lastKnownBalance.current = cached.balance;
      const isStale = Date.now() - cached.timestamp > staleAfterMs;
      setState({
        balance: cached.balance,
        loading: isStale,
        stale: isStale,
        error: null,
      });
    } else {
      setState({
        balance: "0",
        loading: true,
        stale: false,
        error: null,
      });
    }
  }

  useEffect(() => {
    if (!address) return;

    let isMounted = true;

    const fetchBalance = async () => {
      const now = Date.now();
      const cached = cache.get(cacheKey);

      if (cached) {
        lastKnownBalance.current = cached.balance;
        const timeSinceFetch = now - cached.timestamp;

        if (timeSinceFetch < minFetchIntervalMs) {
          setState({
            balance: cached.balance,
            loading: false,
            stale: false,
            error: null,
          });
          return;
        }

        const isStale = timeSinceFetch > staleAfterMs;
        if (!isStale) {
          setState({
            balance: cached.balance,
            loading: false,
            stale: false,
            error: null,
          });
          return;
        }

        setState((prev) => ({
          ...prev,
          balance: cached.balance,
          loading: true,
          stale: true,
        }));
      } else {
        setState({
          balance: "0",
          loading: true,
          stale: false,
          error: null,
        });
      }

      try {
        let fetchPromise = inFlightRequests.get(cacheKey);
        if (!fetchPromise) {
          if (tokenId) {
            fetchPromise = getTokenBalance(address, tokenId)
              .then((b) => b.toString())
              .finally(() => {
                inFlightRequests.delete(cacheKey);
              });
          } else {
            fetchPromise = getBalance(address, { asset_type: "native" }).finally(() => {
              inFlightRequests.delete(cacheKey);
            });
          }
          inFlightRequests.set(cacheKey, fetchPromise);
        }

        const newBalance = await fetchPromise;

        if (isMounted) {
          lastKnownBalance.current = newBalance;
          cache.set(cacheKey, { balance: newBalance, timestamp: Date.now() });

          setState({
            balance: newBalance,
            loading: false,
            stale: false,
            error: null,
          });
        }
      } catch (err) {
        if (isMounted) {
          setState((prev) => ({
            ...prev,
            loading: false,
            stale: false,
            error: err instanceof Error ? err.message : "Failed to fetch balance",
          }));
        }
      }
    };

    fetchBalance();

    return () => {
      isMounted = false;
    };
  }, [address, staleAfterMs, cacheKey, tokenId]);

  return state;
}
