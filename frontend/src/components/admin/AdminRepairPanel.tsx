/**
 * AdminRepairPanel
 *
 * Contract-admin diagnostics panel for validating and repairing subscription
 * data integrity issues. Mounted by AdminDashboard.
 *
 * Responsibilities:
 *  - Validate on-chain subscription state against integrity rules
 *  - Display structural inconsistencies in a human-readable format
 *  - Execute repair_subscription transactions (admin-only)
 *  - Show before/after state comparison
 */
import { useCallback, useRef, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import {
  buildRepairSubscriptionTx,
  parseSubscriptionRepairedEvent,
  validateSubscription,
} from "../../stellar";
import { friendlyError } from "../../utils/errors";
import {
  collectValidationMessages,
  formatViolation,
  hasValidationFailures,
} from "../../utils/subscriptionValidation";
import type { SubscriptionValidationReport } from "../../types";
import { useAdmin } from "../../hooks/useAdmin";
import { useSubscription } from "../../hooks/useSubscription";
import { useTransaction } from "../../hooks/useTransaction";
import { useToast } from "../../hooks/useToast";
import { useI18n } from "../../i18n";
import AddressInput from "../AddressInput";
import ConfirmModal from "../ConfirmModal";
import Spinner from "../Spinner";
import ToastContainer from "../Toast";
import { AdminRepairSkeleton } from "../Skeleton";

interface Props {
  adminKey: string;
  onSign: (xdr: string) => Promise<string>;
  gatePassed?: boolean;
}

type ValidationPhase = "idle" | "loading" | "success" | "error";

function ViolationList({ items, prefix }: { items: string[]; prefix: string }) {
  if (items.length === 0) return null;

  return (
    <ul className="subscription-repair-panel__violations">
      {items.map((item) => (
        <li key={`${prefix}-${item}`}>{formatViolation(item)}</li>
      ))}
    </ul>
  );
}

export default function AdminRepairPanel({ adminKey, onSign, gatePassed = true }: Props) {
  const { t } = useI18n();
  const { isAdmin, adminAddress, loading: adminLoading, error: adminError } = useAdmin(adminKey);
  const { toasts, addToast, removeToast, pauseToast, resumeToast } = useToast();
  const repairTx = useTransaction();

  const [userAddress, setUserAddress] = useState("");
  const [validatedAddress, setValidatedAddress] = useState<string | null>(null);
  const [report, setReport] = useState<SubscriptionValidationReport | null>(null);
  const [validationPhase, setValidationPhase] = useState<ValidationPhase>("idle");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [showRepairConfirm, setShowRepairConfirm] = useState(false);
  const [repairResultCount, setRepairResultCount] = useState<number | null>(null);
  const [subscriptionRefresh, setSubscriptionRefresh] = useState(0);

  // Monotonic sequence counter — stale validation results (from a previous RPC
  // call that outlived a newer one) are discarded when the seq does not match.
  const latestValidationSeqRef = useRef(0);

  const lookupKey = validatedAddress ?? adminKey;
  const { subscription, refresh: refreshSubscription } = useSubscription(
    lookupKey,
    subscriptionRefresh
  );

  const addressValid = !!userAddress && StrKey.isValidEd25519PublicKey(userAddress.trim());

  const validationMessages = report ? collectValidationMessages(report) : [];
  const hasFailures = report ? hasValidationFailures(report) : false;
  const canRepair =
    isAdmin && gatePassed && hasFailures && !!validatedAddress && repairTx.status !== "pending";

  const runValidation = useCallback(async () => {
    const trimmed = userAddress.trim();
    if (!StrKey.isValidEd25519PublicKey(trimmed)) {
      setValidationError(t("admin.repair.invalidAddress"));
      return;
    }

    const seq = ++latestValidationSeqRef.current;
    const controller = new AbortController();

    setValidationPhase("loading");
    setValidationError(null);
    setReport(null);
    setRepairResultCount(null);
    setValidatedAddress(trimmed);

    try {
      const result = await validateSubscription(adminKey, trimmed);

      // Discard stale results: if a newer validation was started while this one
      // was in-flight, drop this result so the UI reflects the latest request.
      if (seq !== latestValidationSeqRef.current || controller.signal.aborted) return;

      setReport(result);
      setValidationPhase("success");
    } catch (e: unknown) {
      if (seq !== latestValidationSeqRef.current || controller.signal.aborted) return;

      const msg = friendlyError(e instanceof Error ? e.message : String(e));
      setValidationError(msg);
      setValidationPhase("error");
    }
  }, [adminKey, userAddress]);

  async function performRepair() {
    if (!validatedAddress || !canRepair) return;

    setShowRepairConfirm(false);
    setRepairResultCount(null);

    try {
      const hash = await repairTx.submit(async () => {
        const xdr = await buildRepairSubscriptionTx(adminKey, validatedAddress);
        return onSign(xdr);
      });

      const fixedCount = await parseSubscriptionRepairedEvent(hash);
      setRepairResultCount(fixedCount);

      if (fixedCount != null) {
        addToast(t("admin.repair.toastSuccessWithCount", { count: fixedCount }), "success", hash);
      } else {
        addToast(t("admin.repair.toastSuccess"), "success", hash);
      }

      setSubscriptionRefresh((n: number) => n + 1);
      await runValidation();
      await refreshSubscription();
    } catch (e: unknown) {
      const msg = friendlyError(e instanceof Error ? e.message : String(e));
      addToast(t("admin.repair.toastFailed", { error: msg }), "error");
    }
  }

  return (
    <section className="subscription-repair-panel" aria-labelledby="subscription-repair-heading">
      <ToastContainer
        toasts={toasts}
        onRemove={removeToast}
        onPause={pauseToast}
        onResume={resumeToast}
      />

      <header className="mb-4">
        <h3 id="subscription-repair-heading" className="text-lg font-semibold">
          {t("admin.repair.heading")}
        </h3>
        <p className="text-sm text-muted">
          {t("admin.repair.description")}
        </p>
      </header>

      {/* ── Loading state (admin credential check) ── */}
      {adminLoading && (
        <AdminRepairSkeleton />
      )}

      {!adminLoading && (!isAdmin || !gatePassed) && (
        <div className="network-warning mb-4" role="alert">
          <span>🔒</span>
          <span>
            {!gatePassed
              ? t("admin.repair.gateFailed")
              : adminError
                ? adminError
                : adminAddress
                  ? t("admin.repair.notAdmin")
                  : t("admin.repair.unverified")}
          </span>
        </div>
      )}

      {isAdmin && (
        <p className="text-sm text-muted mb-4">
          {t("admin.repair.signedInAs")} <code className="text-xs">{adminAddress?.slice(0, 8)}…</code>
        </p>
      )}

      <div className="form-group mb-4">
        <AddressInput label={t("admin.repair.subscriberAddress")} value={userAddress} onChange={setUserAddress} />
        {/* Re-running while a request is in flight is intentionally allowed:
            `latestValidationSeqRef` discards the stale response. Native
            `disabled` would make that race guard unreachable from the UI. */}
        <button
          type="button"
          className="btn-primary mt-3"
          onClick={runValidation}
          disabled={!addressValid}
          aria-busy={validationPhase === "loading"}
          aria-disabled={!addressValid || validationPhase === "loading"}
        >
          {validationPhase === "loading" ? (
            <span className="flex gap-2 items-center">
              <Spinner size="sm" />
              {t("admin.repair.validating")}
            </span>
          ) : (
            t("admin.repair.validateButton")
          )}
        </button>
      </div>

      {/* ── Idle / empty state — no validation run yet ── */}
      {validationPhase === "idle" && (
        <p
          className="text-sm text-muted"
          data-testid="repair-empty-state"
          aria-live="polite"
        >
          {t("admin.repair.emptyState")}
        </p>
      )}

      {/* ── Error state — validation RPC failed ── */}
      {validationPhase === "error" && validationError && (
        <div
          className="card mb-4"
          role="alert"
          data-testid="repair-validation-error"
          style={{ borderColor: "var(--color-danger)" }}
        >
          <h4 className="text-base font-semibold mb-2">{t("admin.repair.validationErrorHeading")}</h4>
          <p className="text-sm text-error mb-3">{validationError}</p>
          <button type="button" className="btn-secondary" onClick={runValidation}>
            {t("admin.repair.retryValidation")}
          </button>
        </div>
      )}

      {/* ── Success state ── */}
      {validationPhase === "success" && report && (
        <div className="card mb-4" aria-live="polite" data-testid="repair-report">
          {hasFailures ? (
            <>
              <h4 className="text-base font-semibold mb-2" style={{ color: "var(--color-danger)" }}>
                {t("admin.repair.validationFailedHeading")}
              </h4>
              <ul className="subscription-repair-panel__violations">
                {validationMessages.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>

              {report.missingRecords.length > 0 && (
                <details className="mb-3 mt-3">
                  <summary className="text-sm font-medium cursor-pointer">
                    {t("admin.repair.missingRecords", { count: report.missingRecords.length })}
                  </summary>
                  <ViolationList items={report.missingRecords} prefix="missing" />
                </details>
              )}

              {report.invalidStateTransitions.length > 0 && (
                <details className="mb-3">
                  <summary className="text-sm font-medium cursor-pointer">
                    {t("admin.repair.invalidTransitions", { count: report.invalidStateTransitions.length })}
                  </summary>
                  <ViolationList items={report.invalidStateTransitions} prefix="transition" />
                </details>
              )}

              {report.corruptedReferences.length > 0 && (
                <details className="mb-3">
                  <summary className="text-sm font-medium cursor-pointer">
                    {t("admin.repair.corruptedReferences", { count: report.corruptedReferences.length })}
                  </summary>
                  <ViolationList items={report.corruptedReferences} prefix="ref" />
                </details>
              )}

              <button
                type="button"
                className="btn-danger mt-3"
                disabled={!canRepair}
                aria-disabled={!canRepair}
                onClick={() => setShowRepairConfirm(true)}
                title={!isAdmin ? t("admin.repair.adminWalletRequired") : undefined}
              >
                {repairTx.status === "pending" ? t("admin.repair.repairing") : t("admin.repair.repairButton")}
              </button>

              {!isAdmin && (
                <p className="text-sm text-muted mt-2">
                  {t("admin.repair.repairRequiresAdmin")}
                </p>
              )}
            </>
          ) : (
            <>
              <h4
                className="text-base font-semibold mb-2"
                style={{ color: "var(--color-success)" }}
              >
                {t("admin.repair.validationPassedHeading")}
              </h4>
              <p className="text-sm text-muted">
                {t("admin.repair.validationPassedDescription")}
              </p>
            </>
          )}

          {repairResultCount != null && (
            <div
              className="mt-4 p-3 rounded-md"
              style={{ background: "var(--color-success-bg)", color: "var(--color-success-text)" }}
              role="status"
            >
              <strong>{t("admin.repair.repairSuccessful")}</strong>
              <p className="text-sm mb-0 mt-1">{t("admin.repair.fixedInconsistencies", { count: repairResultCount })}</p>
            </div>
          )}

          {validatedAddress && subscription && (
            <details className="mt-4">
              <summary className="text-sm font-medium cursor-pointer">
                {t("admin.repair.currentState")}
              </summary>
              <pre className="text-xs mt-2 overflow-auto">
                {JSON.stringify(subscription, null, 2)}
              </pre>
            </details>
          )}
        </div>
      )}

      {showRepairConfirm && (
        <ConfirmModal
          message={t("admin.repair.confirmMessage", { address: validatedAddress ?? "" })}
          onConfirm={performRepair}
          onCancel={() => setShowRepairConfirm(false)}
        />
      )}
    </section>
  );
}
