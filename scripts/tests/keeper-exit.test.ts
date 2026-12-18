/**
 * keeper-exit.test.ts — every keeper exit goes through requestShutdown() (#1659).
 *
 * Each failure path must run the registered cleanup hooks (lock release
 * first) and then exit with the documented code (lib/shutdown.ts: 0 = clean,
 * 1 = failure).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EXIT_FAILURE,
  EXIT_OK,
  registerCleanupHook,
  requestShutdown,
  resetExitState,
  setExitHandler,
} from "../lib/shutdown.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("requestShutdown", () => {
  const exit = vi.fn();
  let restore: () => void;
  let events: string[];

  beforeEach(() => {
    resetExitState();
    exit.mockReset();
    events = [];
    restore = setExitHandler((code) => {
      events.push(`exit:${code}`);
      exit(code);
    });
    registerCleanupHook("lock-release", () => {
      events.push("lock-released");
    });
    registerCleanupHook("metrics-flush", () => {
      events.push("metrics-flushed");
    });
  });

  afterEach(() => {
    restore();
    resetExitState();
  });

  const paths: Array<[string, number]> = [
    ["invalid configuration", EXIT_FAILURE],
    ["charge cycle failed", EXIT_FAILURE],
    ["incomplete shutdown", EXIT_FAILURE],
    ["shutdown timeout", EXIT_FAILURE],
    ["fatal error", EXIT_FAILURE],
    ["help", EXIT_OK],
    ["once complete", EXIT_OK],
  ];

  it.each(paths)("releases the lock before exiting: %s", async (reason, code) => {
    await requestShutdown(code, reason);
    expect(events).toEqual(["lock-released", "metrics-flushed", `exit:${code}`]);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("still exits and runs later hooks when a hook throws", async () => {
    registerCleanupHook("db-close", () => {
      throw new Error("boom");
    });
    registerCleanupHook("last", () => {
      events.push("last");
    });
    await requestShutdown(EXIT_FAILURE, "fatal error");
    expect(events).toContain("last");
    expect(exit).toHaveBeenCalledWith(EXIT_FAILURE);
  });

  it("is idempotent: repeat calls share the first exit", async () => {
    await Promise.all([
      requestShutdown(EXIT_FAILURE, "first"),
      requestShutdown(EXIT_OK, "second"),
    ]);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(EXIT_FAILURE);
  });
});

describe("process.exit usage", () => {
  it("keeper.ts never calls process.exit directly", () => {
    const src = readFileSync(join(here, "..", "keeper.ts"), "utf8");
    expect(src).not.toMatch(/process\.exit\(/);
  });
});
