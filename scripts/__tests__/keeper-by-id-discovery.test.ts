import { DatabaseSync } from "node:sqlite";
import { findAdditionalSubscriptionUsers, orderAdditionalSubscriptions } from "../keeper/discovery.js";

describe("by-ID subscription discovery helpers", () => {
  it("finds distinct owners only from by-ID creation events", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("CREATE TABLE events (event_name TEXT, address TEXT)");
      const insert = db.prepare(
        "INSERT INTO events (event_name, address) VALUES (?, ?)",
      );
      insert.run("sub_id_created", "GUSER_A");
      insert.run("sub_id_created", "GUSER_A");
      insert.run("sub_id_created", "GUSER_B");
      insert.run("subscription_charged", "GUSER_C");
      insert.run("sub_id_created", "");

      expect(findAdditionalSubscriptionUsers(db)).toEqual([
        "GUSER_A",
        "GUSER_B",
      ]);
    } finally {
      db.close();
    }
  });

  it("orders mixed owners and multiple IDs by next charge time", () => {
    const ordered = orderAdditionalSubscriptions([
      { user: "GUSER_A", id: 8n, nextChargeAt: 300, amount: 10n },
      { user: "GUSER_A", id: 2n, nextChargeAt: 200, amount: 20n },
      { user: "GUSER_B", id: 1n, nextChargeAt: 200, amount: 30n },
    ]);

    expect(ordered.map(({ user, id }) => [user, id])).toEqual([
      ["GUSER_A", 2n],
      ["GUSER_B", 1n],
      ["GUSER_A", 8n],
    ]);
  });
});
