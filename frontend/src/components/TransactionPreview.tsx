import React from "react";
import type { TxSimulationPreview } from "../stellar";
import { useI18n } from "../i18n";

interface TransactionPreviewProps {
  preview: TxSimulationPreview | null;
  loading?: boolean;
  error?: string | null;
  override?: boolean;
  onOverrideChange?: (value: boolean) => void;
}

/** Displays the simulated fee and any predicted contract failure before signing. */
export default function TransactionPreview({
  preview,
  loading = false,
  error = null,
  override = false,
  onOverrideChange,
}: TransactionPreviewProps) {
  const { t } = useI18n();
  return (
    <div className="tx-simulation-preview" data-testid="tx-simulation-preview">
      {loading && (
        <p className="text-muted text-sm" role="status" data-testid="tx-preview-loading">
          {t("tx.preview.simulating")}
        </p>
      )}

      {!loading && error && (
        <p className="text-muted text-sm" role="status" data-testid="tx-preview-error-rpc">
          {t("tx.preview.simulationUnavailable", { error })}
        </p>
      )}

      {!loading && preview?.feeXlm && (
        <p className="text-sm" data-testid="tx-preview-fee">
          {t("tx.preview.estimatedFee")} <strong>{preview.feeXlm} XLM</strong>
          {preview.feeStroops !== null && (
            <span className="text-muted"> ({t("tx.preview.stroops", { stroops: preview.feeStroops })})</span>
          )}
        </p>
      )}

      {!loading && preview && !preview.feeXlm && !preview.rpcError && (
        <p className="text-muted text-sm" data-testid="tx-preview-fee-unavailable">
          {t("tx.preview.feeUnavailable")}
        </p>
      )}

      {!loading && preview?.errorMessage && (
        <div
          className="card"
          role="alert"
          data-testid="tx-preview-failure"
          style={{
            background: "var(--color-danger-bg)",
            border: "1px solid var(--color-danger)",
            padding: "8px 12px",
            marginTop: 8,
          }}
        >
          <p className="text-sm" style={{ color: "var(--color-danger-text)" }}>
            <strong>{t("tx.preview.problemDetected")}</strong> {preview.errorMessage}
            {preview.errorCode && (
              <span className="text-muted"> ({preview.errorCode})</span>
            )}
          </p>
          {preview.overrideAllowed && onOverrideChange && (
            <label className="text-sm" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={override}
                onChange={(e) => onOverrideChange(e.target.checked)}
                data-testid="tx-preview-override"
              />
              {t("tx.preview.overrideConfirm")}
            </label>
          )}
          {!preview.overrideAllowed && (
            <p className="text-xs text-muted" data-testid="tx-preview-blocked">
              {t("tx.preview.signingBlocked")}
              {override && ` ${t("tx.preview.overrideUnavailable")}`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
