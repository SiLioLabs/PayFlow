import React from "react";
import ErrorRecovery from "./ErrorRecovery";
import type { SubscriptionHealth } from "../stellar";
import { useI18n } from "../i18n";

interface SubscriptionCardStatusProps {
  status: string;
  isError: boolean;
  error?: string | null;
  health: SubscriptionHealth | null;
  onIncreaseAllowance: () => void;
}

export default function SubscriptionCardStatus({
  status,
  isError,
  error,
  health,
  onIncreaseAllowance,
}: SubscriptionCardStatusProps) {
  const { t } = useI18n();

  if (!status) return null;

  const statusLabel = isError
    ? t("cards.status.error", { status })
    : t("cards.status.success", { status });

  return (
    <>
      <p
        className={`form-status ${isError ? "text-error" : "text-success"}`}
        role="status"
        data-testid="subscription-card-status"
        style={{ color: isError ? "var(--color-danger)" : "var(--color-success)" }}
      >
        {statusLabel}
      </p>
      {isError && (
        <ErrorRecovery
          error={error || status}
          health={health}
          onIncreaseAllowance={
            health && !health.has_sufficient_allowance ? onIncreaseAllowance : undefined
          }
        />
      )}
    </>
  );
}