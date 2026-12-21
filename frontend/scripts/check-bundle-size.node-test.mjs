import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateBundleSizes } from "./check-bundle-size.mjs";

describe("evaluateBundleSizes", () => {
  it("applies vendor-specific budgets and the fallback to each chunk", () => {
    const results = evaluateBundleSizes([
      { name: "stellar-sdk-abc.js", size: 450 * 1024 },
      { name: "react-vendor-def.js", size: 190 * 1024 },
      { name: "index-ghi.js", size: 290 * 1024 },
    ]);

    assert.deepEqual(results.map(({ budget, overBudget }) => [budget, overBudget]), [
      [500 * 1024, false],
      [200 * 1024, false],
      [300 * 1024, false],
    ]);
  });

  it("flags a chunk that exceeds its per-chunk budget", () => {
    const results = evaluateBundleSizes([{ name: "stellar-sdk-abc.js", size: 500 * 1024 + 1 }]);

    assert.equal(results[0].overBudget, true);
  });

  it("flags a chunk over the per-chunk budget even when under its category budget", () => {
    const results = evaluateBundleSizes([
      { name: "stellar-sdk-abc.js", size: 350 * 1024 },
    ]);

    assert.equal(results[0].budget, 500 * 1024);
    assert.equal(results[0].overBudget, true);
  });

  it("passes chunks that are within both category and per-chunk budgets", () => {
    const results = evaluateBundleSizes([
      { name: "stellar-sdk-abc.js", size: 200 * 1024 },
      { name: "react-vendor-def.js", size: 100 * 1024 },
      { name: "index-ghi.js", size: 150 * 1024 },
    ]);

    assert.deepEqual(results.map(({ overBudget }) => overBudget), [false, false, false]);
  });

  it("excludes lazily loaded wallet chunks from the initial JS size calculation", () => {
    const results = evaluateBundleSizes([
      { name: "index-ghi.js", size: 120 * 1024 },
      { name: "wallet-freighter-abc.js", size: 80 * 1024 },
      { name: "wallet-walletconnect-def.js", size: 300 * 1024 },
    ]);

    const initialJsSize = results
      .filter(({ lazy }) => !lazy)
      .reduce((total, { size }) => total + size, 0);

    assert.equal(initialJsSize, 120 * 1024);
  });
});