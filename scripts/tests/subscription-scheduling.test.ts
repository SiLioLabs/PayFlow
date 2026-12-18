import { describe, expect, it } from "vitest";
import { selectDueByIdSubscriptions } from "../lib/subscription-scheduling.js";

describe("selectDueByIdSubscriptions", () => {
  it("schedules due by-id subscriptions from a mixed legacy/by-id set", () => {
    const mixed = [
      { user: "legacy-user", id: 0, dueAt: 90 },
      { user: "shared-user", id: 1, dueAt: 80 },
      { user: "shared-user", id: 2, dueAt: 110 },
      { user: "by-id-only-user", id: 3, dueAt: 70 },
    ];

    expect(selectDueByIdSubscriptions(mixed, 100, 30)).toEqual([
      { user: "by-id-only-user", id: 3, dueAt: 70 },
      { user: "shared-user", id: 1, dueAt: 80 },
    ]);
  });

  it("does not repeatedly attempt subscriptions past the grace window", () => {
    expect(
      selectDueByIdSubscriptions(
        [{ user: "late-user", id: 4, dueAt: 60 }],
        100,
        30,
      ),
    ).toEqual([]);
  });
});
