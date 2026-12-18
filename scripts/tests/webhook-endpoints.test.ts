/**
 * Multiple webhook endpoints, event filters and secret rotation (#1485).
 * Per-endpoint concurrency, rate limits and queue overflow (#1653).
 */
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import {
  parseWebhookEndpoints,
  endpointsForEvent,
  dispatchWebhookEvent,
  setWebhookFetch,
  verifyWebhookSignature,
  sendWebhook,
  EndpointQueue,
  TokenBucket,
  _clearEndpointQueues,
  setSleep,
  type WebhookEndpoint,
} from "../webhook";

const DLQ = join(tmpdir(), `pf-endpoints-dlq-${process.pid}.jsonl`);

type Delivery = { url: string; body: string; headers: Record<string, string> };
let deliveries: Delivery[] = [];

beforeEach(() => {
  deliveries = [];
  setWebhookFetch((async (url: string, init?: RequestInit) => {
    deliveries.push({ url, body: String(init?.body), headers: init?.headers as Record<string, string> });
    return new Response(null, { status: 200 });
  }) as typeof fetch);
});

afterEach(() => setWebhookFetch(globalThis.fetch));

describe("parseWebhookEndpoints", () => {
  it("parses endpoints, filters and env-referenced secrets", () => {
    const eps = parseWebhookEndpoints(
      JSON.stringify([
        { id: "billing", url: "https://billing.example.com/hook", events: ["charged"], secrets: [{ id: "k1", secretEnv: "BILLING_SECRET" }] },
        { id: "all", url: "https://all.example.com/hook", secrets: [{ id: "a1", secret: "s-all" }] },
      ]),
      { BILLING_SECRET: "s-billing" },
    );
    expect(eps[0]).toEqual({ id: "billing", url: "https://billing.example.com/hook", events: ["charged"], secrets: [{ id: "k1", secret: "s-billing" }] });
    expect(eps[1].events).toBeUndefined();
  });

  it.each([
    ["duplicate ids", [{ id: "a", url: "https://x.example", secrets: [{ id: "k", secret: "s" }] }, { id: "a", url: "https://y.example", secrets: [{ id: "k", secret: "s" }] }]],
    ["more than two secrets", [{ id: "a", url: "https://x.example", secrets: [{ id: "1", secret: "s" }, { id: "2", secret: "s" }, { id: "3", secret: "s" }] }]],
    ["no secrets", [{ id: "a", url: "https://x.example", secrets: [] }]],
    ["non-http url", [{ id: "a", url: "ftp://x.example", secrets: [{ id: "k", secret: "s" }] }]],
    ["both secret and secretEnv", [{ id: "a", url: "https://x.example", secrets: [{ id: "k", secret: "s", secretEnv: "E" }] }]],
    ["empty list", []],
  ])("rejects %s", (_name, config) => {
    expect(() => parseWebhookEndpoints(JSON.stringify(config), {})).toThrow();
  });

  it("fails when a secretEnv variable is missing", () => {
    const cfg = [{ id: "a", url: "https://x.example", secrets: [{ id: "k", secretEnv: "MISSING_SECRET" }] }];
    expect(() => parseWebhookEndpoints(JSON.stringify(cfg), {})).toThrow(/MISSING_SECRET/);
  });
});

describe("event routing", () => {
  const endpoints: WebhookEndpoint[] = [
    { id: "billing", url: "https://billing.example.com", events: ["charged", "cancelled"], secrets: [{ id: "b1", secret: "sb" }] },
    { id: "lifecycle", url: "https://lifecycle.example.com", events: ["subscribed", "cancelled"], secrets: [{ id: "l1", secret: "sl" }] },
    { id: "everything", url: "https://all.example.com", events: ["*"], secrets: [{ id: "e1", secret: "se" }] },
    { id: "unfiltered", url: "https://unfiltered.example.com", secrets: [{ id: "u1", secret: "su" }] },
  ];

  it("selects endpoints per filter", () => {
    expect(endpointsForEvent(endpoints, "charged").map((e) => e.id)).toEqual(["billing", "everything", "unfiltered"]);
    expect(endpointsForEvent(endpoints, "cancelled").map((e) => e.id)).toEqual(["billing", "lifecycle", "everything", "unfiltered"]);
    expect(endpointsForEvent(endpoints, "paused").map((e) => e.id)).toEqual(["everything", "unfiltered"]);
  });

  it("delivers each event only to matching endpoints, signed with that endpoint's key", async () => {
    await dispatchWebhookEvent("subscribed", { type: "subscribed" }, endpoints, DLQ);

    expect(deliveries.map((d) => d.url).sort()).toEqual(
      ["https://all.example.com", "https://lifecycle.example.com", "https://unfiltered.example.com"],
    );
    const lifecycle = deliveries.find((d) => d.url === "https://lifecycle.example.com")!;
    expect(lifecycle.headers["X-PayFlow-Key-Id"]).toBe("l1");
    expect(verifyWebhookSignature({
      secret: "sl", body: lifecycle.body,
      timestamp: lifecycle.headers["X-PayFlow-Timestamp"], signature: lifecycle.headers["X-PayFlow-Signature-V2"],
    })).toBe(true);
  });
});

describe("secret rotation without downtime", () => {
  const rotating: WebhookEndpoint = {
    id: "merchant",
    url: "https://merchant.example.com",
    secrets: [{ id: "k2", secret: "new-secret" }, { id: "k1", secret: "old-secret" }],
  };

  async function deliver(endpoint: WebhookEndpoint): Promise<Delivery> {
    await dispatchWebhookEvent("charged", { type: "charged", amount: "10" }, [endpoint], DLQ);
    return deliveries[deliveries.length - 1];
  }

  const verifyAs = (secret: string | string[], d: Delivery) =>
    verifyWebhookSignature({
      secret,
      body: d.body,
      timestamp: d.headers["X-PayFlow-Timestamp"],
      signature: d.headers["X-PayFlow-Signature-V2"],
      signatures: d.headers["X-PayFlow-Signatures"],
    });

  it("signs with every active key so receivers on either secret keep verifying", async () => {
    const d = await deliver(rotating);

    expect(d.headers["X-PayFlow-Key-Id"]).toBe("k2");
    expect(d.headers["X-PayFlow-Signatures"]).toMatch(/^k2=[0-9a-f]{64},k1=[0-9a-f]{64}$/);
    expect(verifyAs("old-secret", d)).toBe(true); // receiver not yet updated
    expect(verifyAs("new-secret", d)).toBe(true); // receiver already updated
    expect(verifyAs(["new-secret", "old-secret"], d)).toBe(true); // receiver accepting both
  });

  it("stops accepting the old secret once it is removed from the config", async () => {
    const d = await deliver({ ...rotating, secrets: [rotating.secrets[0]] });

    expect(d.headers["X-PayFlow-Signatures"]).toMatch(/^k2=[0-9a-f]{64}$/);
    expect(verifyAs("new-secret", d)).toBe(true);
    expect(verifyAs("old-secret", d)).toBe(false);
  });
});

// ── Per-endpoint queue (#1653) ────────────────────────────────────────────────

describe("EndpointQueue — concurrency", () => {
  it("runs at most `concurrency` thunks at once", async () => {
    const queue = new EndpointQueue(2, Number.MAX_SAFE_INTEGER, null);

    let concurrent = 0;
    let maxConcurrent = 0;

    const thunk = () =>
      new Promise<void>((resolve) => {
        concurrent++;
        if (concurrent > maxConcurrent) maxConcurrent = concurrent;
        // Yield to let other thunks start, then finish.
        setImmediate(() => { concurrent--; resolve(); });
      });

    await Promise.all([queue.run(thunk), queue.run(thunk), queue.run(thunk), queue.run(thunk)]);
    expect(maxConcurrent).toBeLessThanOrEqual(2);
  });

  it("preserves FIFO order for sequential deliveries", async () => {
    const queue = new EndpointQueue(1, Number.MAX_SAFE_INTEGER, null);
    const order: number[] = [];

    const thunks = [1, 2, 3].map((n) => () =>
      new Promise<void>((resolve) => { order.push(n); resolve(); }),
    );

    await Promise.all(thunks.map((t) => queue.run(t)));
    expect(order).toEqual([1, 2, 3]);
  });
});

describe("EndpointQueue — overflow to DLQ", () => {
  beforeEach(() => {
    _clearEndpointQueues();
    setSleep(async () => {});
  });
  afterEach(() => {
    setWebhookFetch(globalThis.fetch);
    _clearEndpointQueues();
  });

  it("routes overflow deliveries to the DLQ immediately", async () => {
    const dlqPath = join(tmpdir(), `pf-overflow-dlq-${process.pid}.jsonl`);

    // Block all in-flight slots so the queue fills up.
    let unblockAll!: () => void;
    const blocker = new Promise<void>((resolve) => { unblockAll = resolve; });

    setWebhookFetch(async () => {
      await blocker;
      return new Response(null, { status: 200 });
    });

    const config = {
      url: "https://slow.example.com/hook",
      secret: "s",
      dlqFile: dlqPath,
      concurrency: 1,
      maxQueueSize: 1,  // only one delivery may wait behind the single in-flight slot
    };

    // First delivery occupies the in-flight slot.
    const first = sendWebhook({ n: 1 }, config);
    // Second delivery fills the pending queue.
    const second = sendWebhook({ n: 2 }, config);
    // Third delivery finds the queue full → overflow to DLQ.
    await sendWebhook({ n: 3 }, config);

    expect(existsSync(dlqPath)).toBe(true);
    const lines = readFileSync(dlqPath, "utf-8").trim().split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry.error).toBe("queue overflow");
    expect(entry.payload).toEqual({ n: 3 });

    // Unblock remaining deliveries.
    unblockAll();
    await Promise.all([first, second]);
  });
});

describe("parseWebhookEndpoints — concurrency / rateLimit fields", () => {
  it("parses concurrency, maxQueueSize and rateLimit", () => {
    const eps = parseWebhookEndpoints(
      JSON.stringify([{
        id: "ep",
        url: "https://ep.example.com/hook",
        secrets: [{ id: "k1", secret: "s" }],
        concurrency: 4,
        maxQueueSize: 100,
        rateLimit: 10,
      }]),
    );
    expect(eps[0].concurrency).toBe(4);
    expect(eps[0].maxQueueSize).toBe(100);
    expect(eps[0].rateLimit).toBe(10);
  });

  it("rejects non-positive concurrency", () => {
    expect(() =>
      parseWebhookEndpoints(JSON.stringify([{
        id: "ep",
        url: "https://ep.example.com/hook",
        secrets: [{ id: "k1", secret: "s" }],
        concurrency: 0,
      }])),
    ).toThrow();
  });

  it("rejects negative maxQueueSize", () => {
    expect(() =>
      parseWebhookEndpoints(JSON.stringify([{
        id: "ep",
        url: "https://ep.example.com/hook",
        secrets: [{ id: "k1", secret: "s" }],
        maxQueueSize: -1,
      }])),
    ).toThrow();
  });
});
