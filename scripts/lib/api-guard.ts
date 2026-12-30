/**
 * api-guard.ts — optional API-key authentication and token-bucket rate limiting
 * for the indexer HTTP API (see docs/INDEXER-API.md). Both are off by default.
 *
 * Keys are never stored or compared in plaintext: each configured key and each
 * presented key is hashed with SHA-256 and the digests are compared in constant
 * time, so neither timing nor logs leak a key.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

const digest = (value: string): Buffer => createHash("sha256").update(value, "utf8").digest();

/** Returns a function telling whether a presented key matches any configured key. */
export function createKeyChecker(keys: readonly string[]): (presented: string | undefined) => boolean {
  const digests = keys.map(digest);
  return (presented) => {
    if (!presented) return false;
    const candidate = digest(presented);
    // Compare against every key (no early exit) so timing does not reveal which matched.
    let ok = false;
    for (const d of digests) ok = timingSafeEqual(d, candidate) || ok;
    return ok;
  };
}

/** Reads the key from `Authorization: Bearer <key>` or `X-API-Key`. */
export function extractApiKey(headers: IncomingHttpHeaders): string | undefined {
  const auth = headers.authorization;
  if (typeof auth === "string") {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1].trim();
  }
  const x = headers["x-api-key"];
  const value = Array.isArray(x) ? x[0] : x;
  return value?.trim() || undefined;
}

/** A stable, non-reversible identifier for a key, safe to use as a map key or log field. */
export function keyFingerprint(key: string): string {
  return `key:${digest(key).toString("hex").slice(0, 16)}`;
}

export interface RateLimitConfig {
  /** Maximum burst (bucket size) per client. */
  capacity: number;
  /** Tokens added per second. */
  refillPerSecond: number;
}

export interface RateDecision {
  allowed: boolean;
  /** Whole seconds until a token is available (0 when allowed). */
  retryAfterSeconds: number;
}

export interface TokenBucketLimiter {
  take(clientId: string): RateDecision;
  /** Number of clients currently tracked (for tests and metrics). */
  size(): number;
}

/**
 * Per-client token bucket. Each request consumes one token; tokens refill
 * continuously up to `capacity`. At most `maxClients` buckets are kept: the least
 * recently used client is dropped first, so memory stays bounded.
 */
export function createTokenBucketLimiter(
  config: RateLimitConfig,
  now: () => number = Date.now,
  maxClients = 10_000,
): TokenBucketLimiter {
  const buckets = new Map<string, { tokens: number; updatedAt: number }>();
  return {
    take(clientId) {
      const t = now();
      let b = buckets.get(clientId);
      if (b) {
        buckets.delete(clientId); // re-insert below to mark as most recently used
        b.tokens = Math.min(config.capacity, b.tokens + ((t - b.updatedAt) / 1000) * config.refillPerSecond);
        b.updatedAt = t;
      } else {
        b = { tokens: config.capacity, updatedAt: t };
        if (buckets.size >= maxClients) {
          const oldest = buckets.keys().next().value;
          if (oldest !== undefined) buckets.delete(oldest);
        }
      }
      buckets.set(clientId, b);
      if (b.tokens >= 1) {
        b.tokens -= 1;
        return { allowed: true, retryAfterSeconds: 0 };
      }
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((1 - b.tokens) / config.refillPerSecond)) };
    },
    size: () => buckets.size,
  };
}
