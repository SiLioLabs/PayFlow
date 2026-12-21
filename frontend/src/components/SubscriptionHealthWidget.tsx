import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePolling } from "../hooks/usePolling";
import { useI18n } from "../i18n";
import {
  CHARGE_SIM_LABELS,
  ChargeSimResult,
  getSubscriptionHealth,
  isSubscriptionHealthy,
  simulateCharge,
  subscriptionHasWarnings,
  SubscriptionHealth,
} from "../stellar";

interface SubscriptionHealthWidgetProps {
  userKey: string;
  /** When true, also dry-run `simulate_charge` and show the outcome. */
  showSimulateCharge?: boolean;
  onHealthChange?: (health: SubscriptionHealth | null) => void;
  onSimulateResult?: (result: ChargeSimResult | null) => void;
}

export default function SubscriptionHealthWidget({
  userKey,
  showSimulateCharge = false,
  onHealthChange,
  onSimulateResult,
}: SubscriptionHealthWidgetProps) {
  const { t } = useI18n();
  const [health, setHealth] = useState<SubscriptionHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [simResult, setSimResult] = useState<ChargeSimResult | null>(null);
  const [simLoading, setSimLoading] = useState(false);

  const onHealthChangeRef = useRef(onHealthChange);
  onHealthChangeRef.current = onHealthChange;
  const onSimulateResultRef = useRef(onSimulateResult);
  onSimulateResultRef.current = onSimulateResult;

  const fetchHealth = useCallback(async () => {
    try {
      setLoading(true);
      const data = await getSubscriptionHealth(userKey);
      setHealth(data);
      setError(!data);
      onHealthChangeRef.current?.(data);
    } catch {
      setError(true);
      setHealth(null);
      onHealthChangeRef.current?.(null);
    } finally {
      setLoading(false);
    }
  }, [userKey]);

  usePolling({
    callback: fetchHealth,
    interval: 30000,
    enabled: true,
  });

  // Initial fetch
  useEffect(() => {
    fetchHealth();
  }, [fetchHealth]);

  const fetchSim = useCallback(async () => {
    if (!showSimulateCharge) {
      setSimResult(null);
      onSimulateResultRef.current?.(null);
      return;
    }
    try {
      setSimLoading(true);
      const result = await simulateCharge(userKey);
      setSimResult(result);
      onSimulateResultRef.current?.(result);
    } catch {
      setSimResult(null);
      onSimulateResultRef.current?.(null);
    } finally {
      setSimLoading(false);
    }
  }, [userKey, showSimulateCharge]);

  usePolling({
    callback: fetchSim,
    interval: 30000,
    enabled: showSimulateCharge,
  });

  // Initial sim fetch
  useEffect(() => {
    if (showSimulateCharge) {
      fetchSim();
    }
  }, [fetchSim, showSimulateCharge]);

  if (loading && !health) {
    return (
      <div
        className="card"
        data-testid="subscription-health-loading"
        style={{ padding: "var(--space-3)", marginBottom: "var(--space-4)" }}
      >
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <div
            className="skeleton-block"
            style={{ width: "20px", height: "20px", borderRadius: "50%" }}
          ></div>
          <div className="skeleton-block" style={{ width: "100px", height: "20px" }}></div>
        </div>
      </div>
    );
  }

  if (error || !health) {
    return (
      <div
        className="card"
        data-testid="subscription-health-unavailable"
        style={{ padding: "var(--space-3)", marginBottom: "var(--space-4)" }}
      >
        <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
          {t("cards.health.unavailable")}
        </p>
      </div>
    );
  }

  const healthy = isSubscriptionHealthy(health);
  const needsAttention = subscriptionHasWarnings(health);
  const simRisky = simResult && simResult !== "WouldSucceed" && simResult !== "NotDue";

  return (
    <div
      className={`card ${healthy && !needsAttention ? "status-active" : "status-danger"}`}
      data-testid="subscription-health-widget"
      data-healthy={healthy && !needsAttention ? "true" : "false"}
      style={{
        padding: "var(--space-3)",
        marginBottom: "var(--space-4)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
        <span style={{ fontSize: "1.2rem" }}>{healthy && !needsAttention ? "✅" : "⚠️"}</span>
        <h4 style={{ margin: 0 }} data-testid="subscription-health-status">
          {t("cards.health.title")}:{" "}
          {healthy && !needsAttention ? t("cards.health.statusGood") : t("cards.health.statusNeedsAttention")}
        </h4>
      </div>

      {needsAttention && (
        <ul
          data-testid="subscription-health-issues"
          style={{
            margin: 0,
            paddingLeft: "var(--space-5)",
            fontSize: "0.875rem",
            color: "var(--color-text-muted)",
          }}
        >
          {!health.active && <li>{t("cards.health.issueInactive")}</li>}
          {!health.has_sufficient_allowance && <li>{t("cards.health.issueInsufficientAllowance")}</li>}
          {health.is_paused && <li>{t("cards.health.issuePaused")}</li>}
          {health.within_grace && <li>{t("cards.health.issueGracePeriod")}</li>}
          {health.charge_due && <li>{t("cards.health.issueChargeDue")}</li>}
        </ul>
      )}

      {health.trial_active && healthy && !needsAttention && (
        <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
          {t("cards.health.trialActive")}
        </p>
      )}

      {showSimulateCharge && simLoading && !simResult && (
        <p
          data-testid="simulate-charge-loading"
          style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" }}
        >
          {t("cards.health.checkingNextCharge")}
        </p>
      )}

      {showSimulateCharge && simResult && (
        <p
          data-testid="simulate-charge-readout"
          data-sim-result={simResult}
          style={{
            margin: 0,
            fontSize: "0.875rem",
            color: simRisky ? "var(--color-danger-text)" : "var(--color-text-muted)",
          }}
        >
          {t("cards.health.chargeSimulation")}: {CHARGE_SIM_LABELS[simResult]}
        </p>
      )}
    </div>
  );
}
