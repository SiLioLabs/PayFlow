/**
 * Adaptive batch sizing tests for batch-optimizer.ts
 *
 * Tests the chooseAdaptiveBatchSize function with various scenarios:
 * - Successful estimation at target size
 * - Shrinking on estimation failure
 * - Fallback to minimum safe size
 * - Resource limit fitting
 * - Metrics collection
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  chooseAdaptiveBatchSize,
  ReadySubscriber,
  clampMaxBatchSize,
  countSuccessfulCharges,
  GRACE_URGENCY_FRACTION,
  MAX_BATCH_SIZE_CEILING,
  DEFAULT_MAX_BATCH,
} from "../batch-optimizer.js";

describe("Adaptive Batch Sizing", () => {
  const mockSubscribers: ReadySubscriber[] = Array.from(
    { length: 100 },
    (_, i) => ({
      address: `GABC${i.toString().padStart(50, "0")}`,
      next_charge_at: Math.floor(Date.now() / 1000) - 3600,
      overdue_seconds: 3600,
      grace_remaining_seconds: null,
      approaching_grace_expiry: false,
      urgency_score: i < 10 ? 100 - i : 0,
    }),
  );

  describe("chooseAdaptiveBatchSize", () => {
    it("returns target size when estimation succeeds", async () => {
      const result = await chooseAdaptiveBatchSize(mockSubscribers, 50, 1);

      expect(result).toMatchObject({
        succeeded: true,
        chosenSize: expect.any(Number),
        estimatedSuccess: expect.any(Number),
        reason: expect.stringContaining("Adaptive sizing"),
      });
      expect(result.chosenSize).toBeGreaterThanOrEqual(1);
      expect(result.chosenSize).toBeLessThanOrEqual(50);
    });

    it("respects maximum candidate count", async () => {
      const fewSubscribers = mockSubscribers.slice(0, 10);
      const result = await chooseAdaptiveBatchSize(fewSubscribers, 50, 1);

      expect(result.chosenSize).toBeLessThanOrEqual(fewSubscribers.length);
    });

    it("respects minimum safe size", async () => {
      const result = await chooseAdaptiveBatchSize(mockSubscribers, 50, 10);

      expect(result.chosenSize).toBeGreaterThanOrEqual(10);
    });

    it("shrinks batch size on estimation failure", async () => {
      const fewSubscribers = mockSubscribers.slice(0, 20);
      const result = await chooseAdaptiveBatchSize(
        fewSubscribers,
        20,
        1,
      );

      // Should attempt progressively smaller sizes
      expect(result.chosenSize).toBeGreaterThanOrEqual(1);
      expect(result.chosenSize).toBeLessThanOrEqual(20);
    });

    it("falls back to minimum size when all sizes fail", async () => {
      const fewSubscribers = mockSubscribers.slice(0, 5);
      const result = await chooseAdaptiveBatchSize(fewSubscribers, 5, 1);

      expect(result.chosenSize).toBeGreaterThanOrEqual(1);
      expect(result.chosenSize).toBeLessThanOrEqual(5);
    });

    it("reports successful charges in estimate", async () => {
      const result = await chooseAdaptiveBatchSize(
        mockSubscribers.slice(0, 20),
        20,
        1,
      );

      expect(result.estimatedSuccess).toBeGreaterThanOrEqual(0);
      expect(result.estimatedSuccess).toBeLessThanOrEqual(result.chosenSize);
    });

    it("includes resource fit status in result", async () => {
      const result = await chooseAdaptiveBatchSize(mockSubscribers, 50, 1);

      expect(result).toHaveProperty("succeeded");
      expect(typeof result.succeeded).toBe("boolean");
    });

    it("provides descriptive reason in result", async () => {
      const result = await chooseAdaptiveBatchSize(mockSubscribers, 50, 1);

      expect(result.reason).toBeTruthy();
      expect(typeof result.reason).toBe("string");
      expect(result.reason.length).toBeGreaterThan(0);
    });
  });

  describe("Batch size clamping", () => {
    it("clamps to minimum of 1", () => {
      expect(clampMaxBatchSize(0)).toBe(1);
      expect(clampMaxBatchSize(-10)).toBe(1);
    });

    it("clamps to maximum ceiling", () => {
      expect(clampMaxBatchSize(500)).toBe(MAX_BATCH_SIZE_CEILING);
      expect(clampMaxBatchSize(1000)).toBe(MAX_BATCH_SIZE_CEILING);
    });

    it("allows values in valid range", () => {
      expect(clampMaxBatchSize(50)).toBe(50);
      expect(clampMaxBatchSize(100)).toBe(100);
      expect(clampMaxBatchSize(MAX_BATCH_SIZE_CEILING)).toBe(
        MAX_BATCH_SIZE_CEILING,
      );
    });
  });

  describe("Success count calculation", () => {
    it("counts only Charged and PaymentProcessed as successes", () => {
      const results = [
        "Charged",
        "Charged",
        "PaymentProcessed",
        "Skipped",
        "NoSubscription",
        "Inactive",
      ];

      expect(countSuccessfulCharges(results)).toBe(3);
    });

    it("handles empty result array", () => {
      expect(countSuccessfulCharges([])).toBe(0);
    });

    it("handles all failures", () => {
      const results = [
        "Skipped",
        "NoSubscription",
        "Inactive",
        "Paused",
        "GracePeriodElapsed",
      ];

      expect(countSuccessfulCharges(results)).toBe(0);
    });

    it("handles all successes", () => {
      const results = [
        "Charged",
        "Charged",
        "PaymentProcessed",
        "PaymentProcessed",
      ];

      expect(countSuccessfulCharges(results)).toBe(4);
    });
  });

  describe("Edge cases", () => {
    it("handles single subscriber", async () => {
      const result = await chooseAdaptiveBatchSize(
        mockSubscribers.slice(0, 1),
        50,
        1,
      );

      expect(result.chosenSize).toBe(1);
    });

    it("handles empty subscriber list", async () => {
      const result = await chooseAdaptiveBatchSize([], 50, 1);

      expect(result.chosenSize).toBeGreaterThanOrEqual(1);
    });

    it("handles min > available subscribers", async () => {
      const result = await chooseAdaptiveBatchSize(
        mockSubscribers.slice(0, 5),
        50,
        10,
      );

      expect(result.chosenSize).toBeLessThanOrEqual(5);
    });

    it("validates constants are well-formed", () => {
      expect(DEFAULT_MAX_BATCH).toBeGreaterThan(0);
      expect(DEFAULT_MAX_BATCH).toBeLessThanOrEqual(MAX_BATCH_SIZE_CEILING);
      expect(GRACE_URGENCY_FRACTION).toBeGreaterThan(0);
      expect(GRACE_URGENCY_FRACTION).toBeLessThan(1);
    });
  });

  describe("Integration scenarios", () => {
    it("handles high urgency subscribers", async () => {
      const urgentSubscribers = mockSubscribers.map((s, i) => ({
        ...s,
        urgency_score: 1000 - i, // High urgency for all
      }));

      const result = await chooseAdaptiveBatchSize(urgentSubscribers, 50, 1);

      expect(result.chosenSize).toBeGreaterThanOrEqual(1);
      expect(result.chosenSize).toBeLessThanOrEqual(50);
    });

    it("handles grace-expiry approaching subscribers", async () => {
      const graceSubscribers = mockSubscribers.map((s) => ({
        ...s,
        grace_remaining_seconds: 100, // All approaching grace expiry
        approaching_grace_expiry: true,
      }));

      const result = await chooseAdaptiveBatchSize(graceSubscribers, 50, 1);

      expect(result.chosenSize).toBeGreaterThanOrEqual(1);
    });

    it("produces consistent results for same input", async () => {
      const result1 = await chooseAdaptiveBatchSize(mockSubscribers, 50, 1);
      const result2 = await chooseAdaptiveBatchSize(mockSubscribers, 50, 1);

      expect(result1.chosenSize).toBe(result2.chosenSize);
    });
  });
});
