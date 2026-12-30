import { describe, expect, it } from "vitest";
import {
  createKeyChecker,
  createTokenBucketLimiter,
  extractApiKey,
  keyFingerprint,
} from "../lib/api-guard.js";

describe("createKeyChecker", () => {
  const check = createKeyChecker(["alpha-key", "beta-key"]);

  it("accepts any configured key and rejects everything else", () => {
    expect(check("alpha-key")).toBe(true);
    expect(check("beta-key")).toBe(true);
    expect(check("gamma-key")).toBe(false);
    expect(check("alpha-key ")).toBe(false);
    expect(check("")).toBe(false);
    expect(check(undefined)).toBe(false);
  });

  it("compares keys of different lengths without throwing", () => {
    expect(check("a")).toBe(false);
    expect(check("x".repeat(10_000))).toBe(false);
  });
});

describe("extractApiKey", () => {
  it("reads a Bearer token or the X-API-Key header", () => {
    expect(extractApiKey({ authorization: "Bearer abc" })).toBe("abc");
    expect(extractApiKey({ authorization: "bearer   abc  " })).toBe("abc");
    expect(extractApiKey({ "x-api-key": "xyz" })).toBe("xyz");
    expect(extractApiKey({ "x-api-key": ["first", "second"] })).toBe("first");
  });
  it("ignores other auth schemes and empty values", () => {
    expect(extractApiKey({ authorization: "Basic abc" })).toBeUndefined();
    expect(extractApiKey({ "x-api-key": "  " })).toBeUndefined();
    expect(extractApiKey({})).toBeUndefined();
  });
});

describe("keyFingerprint", () => {
  it("is stable, distinct per key and never contains the key", () => {
    expect(keyFingerprint("secret-1")).toBe(keyFingerprint("secret-1"));
    expect(keyFingerprint("secret-1")).not.toBe(keyFingerprint("secret-2"));
    expect(keyFingerprint("secret-1")).not.toContain("secret");
  });
});

describe("createTokenBucketLimiter", () => {
  it("allows a burst up to capacity, then rejects with a Retry-After", () => {
    let t = 0;
    const limiter = createTokenBucketLimiter({ capacity: 3, refillPerSecond: 1 }, () => t);
    expect([1, 2, 3].map(() => limiter.take("a").allowed)).toEqual([true, true, true]);
    const denied = limiter.take("a");
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(1);
  });

  it("refills over time but never beyond capacity", () => {
    let t = 0;
    const limiter = createTokenBucketLimiter({ capacity: 2, refillPerSecond: 1 }, () => t);
    limiter.take("a");
    limiter.take("a");
    expect(limiter.take("a").allowed).toBe(false);
    t = 1_000;
    expect(limiter.take("a").allowed).toBe(true);
    expect(limiter.take("a").allowed).toBe(false);
    t = 3_600_000; // an hour later the bucket is full, not overflowing
    expect([1, 2, 3].map(() => limiter.take("a").allowed)).toEqual([true, true, false]);
  });

  it("rounds Retry-After up for slow refill rates", () => {
    let t = 0;
    const limiter = createTokenBucketLimiter({ capacity: 1, refillPerSecond: 0.25 }, () => t);
    limiter.take("a");
    expect(limiter.take("a").retryAfterSeconds).toBe(4);
  });

  it("keeps clients independent", () => {
    const limiter = createTokenBucketLimiter({ capacity: 1, refillPerSecond: 0.001 }, () => 0);
    expect(limiter.take("a").allowed).toBe(true);
    expect(limiter.take("a").allowed).toBe(false);
    expect(limiter.take("b").allowed).toBe(true);
  });

  it("bounds memory by evicting the least recently used client", () => {
    const limiter = createTokenBucketLimiter({ capacity: 1, refillPerSecond: 1 }, () => 0, 3);
    for (const id of ["a", "b", "c", "d", "e"]) limiter.take(id);
    expect(limiter.size()).toBe(3);
  });
});
