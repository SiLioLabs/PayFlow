import { describe, expect, it } from "vitest";
import { calculateKeeperTip } from "../lib/keeper-tip.js";

describe("calculateKeeperTip", () => {
  it("calculates the keeper share from the truncated protocol fee", () => {
    expect(calculateKeeperTip(10_000_000n, 500, 2_000, true)).toBe(100_000n);
  });

  it("returns zero when no protocol fee can be collected", () => {
    expect(calculateKeeperTip(10_000_000n, 500, 2_000, false)).toBe(0n);
    expect(calculateKeeperTip(10_000_000n, 0, 2_000, true)).toBe(0n);
  });

  it("uses contract-compatible truncation at both fee steps", () => {
    expect(calculateKeeperTip(19n, 501, 5_000, true)).toBe(0n);
    expect(calculateKeeperTip(10_001n, 1_000, 5_000, true)).toBe(500n);
  });
});
