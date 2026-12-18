/**
 * scripts/tests/metrics-server.test.ts
 *
 * Tests for the Prometheus metrics server (issue #1479).
 *
 * Covers:
 *  - Counter, Gauge, Histogram serialisation
 *  - /metrics endpoint returns correct content type and body
 *  - /health endpoint returns {status: "ok"}
 *  - 404 for unknown paths
 *  - startMetricsServer / stopMetricsServer lifecycle
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import http from "http";
import {
  chargesTotalCounter,
  batchDurationHistogram,
  feeSpendGauge,
  heartbeatCounter,
  dlqSizeGauge,
  recordTypedChargeResults,
  subscriptionTypeChargesCounter,
  keeperTipsCounter,
  keeperTipStroopsCounter,
  recordKeeperTip,
  startMetricsServer,
  stopMetricsServer,
} from "../metrics-server";

// ── Metric primitive tests ────────────────────────────────────────────────────

describe("Counter", () => {
  it("starts at 0 and increments", () => {
    heartbeatCounter.inc();
    const output = (heartbeatCounter as any).serialize() as string;
    expect(output).toContain("payflow_keeper_heartbeat_total");
    // Value will be ≥ 1 because other tests may have incremented
    expect(output).toMatch(/payflow_keeper_heartbeat_total \d+/);
  });

  it("tracks labels independently", () => {
    chargesTotalCounter.inc({ result: "Charged" }, 3);
    chargesTotalCounter.inc({ result: "Failed" }, 1);
    const output = (chargesTotalCounter as any).serialize() as string;
    expect(output).toContain('result="Charged"');
    expect(output).toContain('result="Failed"');
  });

  it("labels charge outcomes by legacy or by-id subscription type", () => {
    recordTypedChargeResults("legacy", { Charged: 2 });
    recordTypedChargeResults("by_id", { Charged: 1, Failed: 1 });
    const output = (subscriptionTypeChargesCounter as any).serialize() as string;
    expect(output).toContain('subscription_type="legacy",result="Charged"');
    expect(output).toContain('subscription_type="by_id",result="Charged"');
    expect(output).toContain('subscription_type="by_id",result="Failed"');
  });

  it("records paid and estimated keeper tips separately", () => {
    recordKeeperTip(250n, "live");
    recordKeeperTip(500n, "dry_run");
    expect((keeperTipsCounter as any).serialize()).toContain('mode="live"');
    expect((keeperTipsCounter as any).serialize()).toContain('mode="dry_run"');
    expect((keeperTipStroopsCounter as any).serialize()).toContain('mode="live"} 250');
    expect((keeperTipStroopsCounter as any).serialize()).toContain('mode="dry_run"} 500');
  });
});

describe("Gauge", () => {
  it("set and read", () => {
    feeSpendGauge.set(42000);
    const output = (feeSpendGauge as any).serialize() as string;
    expect(output).toContain("payflow_keeper_fee_spend_stroops 42000");
  });

  it("inc increments the gauge", () => {
    dlqSizeGauge.set(0);
    dlqSizeGauge.inc();
    dlqSizeGauge.inc();
    const output = (dlqSizeGauge as any).serialize() as string;
    expect(output).toContain("payflow_keeper_dlq_size 2");
  });
});

describe("Histogram", () => {
  it("records observations and updates sum/count", () => {
    batchDurationHistogram.observe(0.5);
    batchDurationHistogram.observe(2);
    const output = (batchDurationHistogram as any).serialize() as string;
    expect(output).toContain("payflow_keeper_batch_duration_seconds_sum");
    expect(output).toContain("payflow_keeper_batch_duration_seconds_count");
    expect(output).toContain('le="+Inf"');
  });
});

// ── HTTP server ───────────────────────────────────────────────────────────────

function fetchUrl(url: string): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          body,
          headers: res.headers as Record<string, string>,
        })
      );
    }).on("error", reject);
  });
}

describe("metrics HTTP server", () => {

  afterEach(async () => {
    await stopMetricsServer();
  });

  it("serves /metrics with correct content-type", async () => {
    startMetricsServer(19091);
    // Give the server a moment to start
    await new Promise((r) => setTimeout(r, 50));

    const res = await fetchUrl("http://127.0.0.1:19091/metrics");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.body).toContain("payflow_keeper_heartbeat_total");
    expect(res.body).toContain("# HELP");
    expect(res.body).toContain("# TYPE");
  });

  it("serves /health with {status: ok}", async () => {
    startMetricsServer(19092);
    await new Promise((r) => setTimeout(r, 50));

    const res = await fetchUrl("http://127.0.0.1:19092/health");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ status: "ok" });
  });

  it("returns 404 for unknown paths", async () => {
    startMetricsServer(19093);
    await new Promise((r) => setTimeout(r, 50));

    const res = await fetchUrl("http://127.0.0.1:19093/unknown");
    expect(res.status).toBe(404);
  });
});

// ── payflow_build_info (issue #1667) ─────────────────────────────────────────

import { metricsText, setBuildInfo } from "../metrics-server";
import {
  readKeeperVersion,
  refreshBuildInfo,
  startBuildInfoRefresh,
} from "../lib/build-info";

function buildInfoLine(text: string): string | undefined {
  return text.split("\n").find((l) => l.startsWith("payflow_build_info{"));
}

describe("payflow_build_info", () => {
  it("is exported as a gauge with the four labels and value 1", async () => {
    setBuildInfo({
      keeperVersion: "0.1.0",
      contractId: "CABC",
      contractVersion: "1.2.3",
      schemaVersion: 4,
    });
    const text = await metricsText();
    expect(text).toContain("# TYPE payflow_build_info gauge");
    expect(buildInfoLine(text)).toBe(
      'payflow_build_info{keeper_version="0.1.0",contract_id="CABC",contract_version="1.2.3",schema_version="4"} 1'
    );
  });

  it("replaces the series on refresh instead of leaving a stale one", async () => {
    setBuildInfo({ contractVersion: "1.2.3", schemaVersion: 4 });
    setBuildInfo({ contractVersion: "1.3.0", schemaVersion: 5 });
    const text = await metricsText();
    expect(text.match(/^payflow_build_info\{/gm)).toHaveLength(1);
    expect(buildInfoLine(text)).toContain('contract_version="1.3.0"');
    expect(buildInfoLine(text)).toContain('schema_version="5"');
  });

  it("escapes label values", async () => {
    setBuildInfo({ contractId: 'a"b\\c\nd' });
    expect(buildInfoLine(await metricsText())).toContain('contract_id="a\\"b\\\\c\\nd"');
  });

  it("refreshBuildInfo keeps the last good labels when the contract read fails", async () => {
    setBuildInfo({ contractVersion: "9.9.9" });
    expect(await refreshBuildInfo(async () => { throw new Error("rpc down"); })).toBe(false);
    expect(await refreshBuildInfo(async () => ({ contractVersion: null, schemaVersion: null }))).toBe(false);
    expect(buildInfoLine(await metricsText())).toContain('contract_version="9.9.9"');
  });

  it("startBuildInfoRefresh publishes immediately and again on each interval", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const stop = startBuildInfoRefresh({
        keeperVersion: "0.1.0",
        contractId: "CREFRESH",
        intervalMs: 1000,
        fetchVersions: async () => ({ contractVersion: `1.0.${calls++}`, schemaVersion: 1 }),
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(buildInfoLine(await metricsText())).toContain('contract_version="1.0.0"');
      await vi.advanceTimersByTimeAsync(1000);
      expect(buildInfoLine(await metricsText())).toContain('contract_version="1.0.1"');
      stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the keeper version from package.json and falls back to unknown", () => {
    expect(readKeeperVersion()).toMatch(/^\d+\.\d+\.\d+/);
    expect(readKeeperVersion("/nonexistent/package.json")).toBe("unknown");
  });
});
