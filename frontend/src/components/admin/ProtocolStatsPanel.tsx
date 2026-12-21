/**
 * ProtocolStatsPanel — read-only aggregate view of protocol-wide stats for
 * operators: active subscription count, fee, grace period, pause state,
 * and schema version. Backed by the contract's `get_protocol_stats` and
 * `contract_health_check` read-only methods.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  getProtocolStats,
  getContractHealthCheck,
  type ProtocolStats,
  type ContractHealthCheckReport,
} from "../../stellar";
import { useI18n } from "../../i18n";

interface Props {
  callerKey: string;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex-between">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-sm font-semibold">{value}</span>
    </div>
  );
}

export default function ProtocolStatsPanel({ callerKey }: Props) {
  const { t } = useI18n();
  const [stats, setStats] = useState<ProtocolStats | null>(null);
  const [health, setHealth] = useState<ContractHealthCheckReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statsResult, healthResult] = await Promise.all([
        getProtocolStats(callerKey),
        getContractHealthCheck(callerKey),
      ]);
      setStats(statsResult);
      setHealth(healthResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [callerKey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <div className="protocol-stats-panel" data-testid="protocol-stats-panel">
      <div className="flex-between mb-4">
        <h3 className="text-lg font-semibold" style={{ margin: 0 }}>
          {t("admin.stats.title")}
        </h3>
        <button
          className="btn-secondary"
          onClick={refresh}
          aria-label={t("admin.stats.refreshAriaLabel")}
        >
          {t("admin.stats.refresh")}
        </button>
      </div>

      {loading && (
        <p className="text-muted" data-testid="protocol-stats-loading">
          {t("admin.stats.loading")}
        </p>
      )}

      {!loading && error && (
        <p style={{ color: "var(--color-danger)" }} role="alert">
          {t("admin.stats.loadError")} {error}
        </p>
      )}

      {!loading && !error && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <Stat
            label={t("admin.stats.activeSubscriptions")}
            value={
              stats
                ? stats.activeCount.toString()
                : health
                  ? health.activeSubscriptionCount.toString()
                  : t("admin.stats.emptyValue")
            }
          />
          <Stat
            label={t("admin.stats.feeBps")}
            value={stats ? stats.feeBps.toString() : t("admin.stats.emptyValue")}
          />
          <Stat
            label={t("admin.stats.gracePeriod")}
            value={stats ? stats.gracePeriod.toString() : t("admin.stats.emptyValue")}
          />
          <Stat
            label={t("admin.stats.contractState")}
            value={
              (stats?.contractPaused ?? health?.contractPaused) === true
                ? t("admin.stats.paused")
                : t("admin.stats.active")
            }
          />
          <Stat
            label={t("admin.stats.whitelistEnabled")}
            value={
              stats
                ? stats.whitelistEnabled
                  ? t("admin.stats.yes")
                  : t("admin.stats.no")
                : t("admin.stats.emptyValue")
            }
          />
          <Stat
            label={t("admin.stats.schemaVersion")}
            value={
              stats
                ? stats.schemaVersion.toString()
                : health
                  ? health.schemaVersion.toString()
                  : t("admin.stats.emptyValue")
            }
          />
          {health && (
            <>
              <Stat
                label={t("admin.stats.overallHealth")}
                value={
                  health.isHealthy
                    ? t("admin.stats.healthy")
                    : t("admin.stats.attentionNeeded")
                }
              />
              <Stat
                label={t("admin.stats.tokenConfigured")}
                value={health.tokenConfigured ? t("admin.stats.yes") : t("admin.stats.no")}
              />
              <Stat
                label={t("admin.stats.adminConfigured")}
                value={health.adminConfigured ? t("admin.stats.yes") : t("admin.stats.no")}
              />
              <Stat
                label={t("admin.stats.feeCollectorSet")}
                value={health.feeCollectorSet ? t("admin.stats.yes") : t("admin.stats.no")}
              />
              <Stat
                label={t("admin.stats.globalVolumeUtilization")}
                value={`${health.globalVolumeUtilizationPct}%`}
              />
              <Stat
                label={t("admin.stats.pendingMerchantPayouts")}
                value={health.pendingMerchantRevCount.toString()}
              />
              <Stat
                label={t("admin.stats.instanceTtl")}
                value={health.instanceTtlLedgers.toString()}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
