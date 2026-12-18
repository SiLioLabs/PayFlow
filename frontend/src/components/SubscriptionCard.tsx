import React, { useEffect, useRef, useState } from "react";
import CopyButton from "./CopyButton";
import NextChargeCountdown from "./NextChargeCountdown";
import SubscriptionActions from "./SubscriptionActions";
import SubscriptionCardModals from "./SubscriptionCardModals";
import SubscriptionCardStatus from "./SubscriptionCardStatus";
import SubscriptionHealthWidget from "./SubscriptionHealthWidget";
import {
  AllowanceHealthBadge,
  SubscriptionStatusBadge,
  TrialBadge,
} from "./SubscriptionStatusBadge";
import { BILLING_INTERVALS, CONTRACT_LIMITS } from "../constants";
import { useResponsive } from "../hooks/useResponsive";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import { useSubscriptionCardState } from "../hooks/useSubscriptionCardState";
import { useToast } from "../hooks/useToast";
import { buildClearMetadataTx, buildSetMetadataTx } from "../stellar";
import type { ChargeSimResult, SubscriptionHealth } from "../stellar";
import type { Subscription } from "../types";
import { friendlyError } from "../utils/errors";
import { formatDateTime } from "../utils/format";

export { computeAllowanceHealth, TrialBadge } from "./SubscriptionStatusBadge";
export type { AllowanceHealth } from "./SubscriptionStatusBadge";

/**
 * UTF-8 byte length of a string — the unit `set_metadata` enforces on-chain
 * (`label.len() > 64` → `MetadataLabelTooLong`), so the editor counts bytes,
 * not JS characters, to keep multi-byte labels honest.
 */
export function labelByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * How long a locally-written label shields the UI from a stale
 * `getSubscription` read. That read is de-duped for 5s (services/rpcCache), so
 * a refresh fired right after a save can still return the pre-write value.
 */
const LABEL_STALE_WINDOW_MS = 10_000;

interface SubscriptionCardProps {
  subscription: Subscription;
  userKey: string;
  onSign: (xdr: string) => Promise<string>;
  onRefresh: () => void;
  onCancelled?: () => void;
  showSimulateCharge?: boolean;
  onHealthChange?: (health: SubscriptionHealth | null) => void;
  onSimulateResult?: (result: ChargeSimResult | null) => void;
}

function formatInterval(secs: number): string {
  const monthly = BILLING_INTERVALS[2].value;
  const weekly = BILLING_INTERVALS[1].value;
  const daily = BILLING_INTERVALS[0].value;
  if (secs >= monthly) return `${Math.round(secs / monthly)}mo`;
  if (secs >= weekly) return `${Math.round(secs / weekly)}w`;
  if (secs >= daily) return `${Math.round(secs / daily)}d`;
  return `${secs}s`;
}

function StackedRow({
  label,
  value,
  isMobile,
}: {
  label: string;
  value: string;
  isMobile: boolean;
}) {
  return (
    <div className={`subscription-row${isMobile ? " subscription-row--stacked" : ""}`}>
      <span className="subscription-row__label">{label}</span>
      <span className="subscription-row__value">{value}</span>
    </div>
  );
}

export default function SubscriptionCard({
  subscription,
  userKey,
  onSign,
  onRefresh,
  onCancelled,
  showSimulateCharge = false,
  onHealthChange,
  onSimulateResult,
}: SubscriptionCardProps) {
  const { merchant, amount, interval, last_charged, active, paused } = subscription;
  const { isMobile } = useResponsive();
  const { displayCurrentAmount } = useAmountDisplay();
  const { addToast } = useToast();
  const [showAllowanceModal, setShowAllowanceModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);

  // ── Label editor (#1622) ───────────────────────────────────────────────────
  const [labelValue, setLabelValue] = useState<string | null>(subscription.label ?? null);
  const [labelEditing, setLabelEditing] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const [labelPending, setLabelPending] = useState<"save" | "clear" | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [labelStatus, setLabelStatus] = useState<string | null>(null);
  const labelWriteAtRef = useRef(0);

  useEffect(() => {
    if (Date.now() - labelWriteAtRef.current < LABEL_STALE_WINDOW_MS) return;
    setLabelValue(subscription.label ?? null);
  }, [subscription.label]);

  const labelBytes = labelByteLength(labelDraft);
  const labelTooLong = labelBytes > CONTRACT_LIMITS.MAX_METADATA_LABEL_BYTES;
  const labelEmpty = labelDraft.length === 0;
  const canSaveLabel = !labelEmpty && !labelTooLong && labelPending === null;

  function openLabelEditor() {
    setLabelDraft(labelValue ?? "");
    setLabelError(null);
    setLabelStatus(null);
    setLabelEditing(true);
  }

  function closeLabelEditor() {
    setLabelEditing(false);
    setLabelError(null);
  }

  async function handleSaveLabel() {
    if (!canSaveLabel) return;
    setLabelPending("save");
    setLabelError(null);
    setLabelStatus(null);
    try {
      const xdr = await buildSetMetadataTx(userKey, labelDraft);
      await onSign(xdr);
      labelWriteAtRef.current = Date.now();
      setLabelValue(labelDraft);
      setLabelEditing(false);
      setLabelStatus("Label saved.");
      addToast("Subscription label saved.", "success");
      onRefresh();
    } catch (err) {
      setLabelError(
        friendlyError(err instanceof Error ? err.message : String(err))
      );
    } finally {
      setLabelPending(null);
    }
  }

  async function handleClearLabel() {
    if (labelPending) return;
    setLabelPending("clear");
    setLabelError(null);
    setLabelStatus(null);
    try {
      const xdr = await buildClearMetadataTx(userKey);
      await onSign(xdr);
      labelWriteAtRef.current = Date.now();
      setLabelValue(null);
      setLabelEditing(false);
      setLabelStatus("Label cleared.");
      addToast("Subscription label cleared.", "success");
      onRefresh();
    } catch (err) {
      setLabelError(
        friendlyError(err instanceof Error ? err.message : String(err))
      );
    } finally {
      setLabelPending(null);
    }
  }
  const cardState = useSubscriptionCardState({
    subscription,
    userKey,
    onSign,
    onRefresh,
    onCancelled,
    onHealthChange,
  });

  const pauseFailed = cardState.hasPauseError;
  const status = pauseFailed
    ? cardState.pauseStatus
    : cardState.cancelStatus || cardState.pauseStatus;

  return (
    <div className={`card${isMobile ? " card--mobile" : ""}`}>
      <div className="subscription-card__header">
        <div>
          <h2 className="subscription-card__title">Your Subscription</h2>
          {labelEditing ? (
            <div className="subscription-card__label-editor" data-testid="label-editor">
              <div className="subscription-card__label-edit-row">
                <input
                  type="text"
                  className="subscription-card__label-input"
                  data-testid="label-input"
                  aria-label="Subscription label"
                  value={labelDraft}
                  onChange={(e) => setLabelDraft(e.target.value)}
                  disabled={labelPending !== null}
                />
                <span
                  className={`subscription-card__label-count${labelTooLong ? " text-error" : ""}`}
                  data-testid="label-byte-count"
                >
                  {labelBytes}/{CONTRACT_LIMITS.MAX_METADATA_LABEL_BYTES} bytes
                </span>
              </div>
              <div className="subscription-card__label-actions">
                <button
                  type="button"
                  className="btn-primary"
                  data-testid="label-save"
                  disabled={!canSaveLabel}
                  onClick={handleSaveLabel}
                >
                  {labelPending === "save" ? "Saving…" : "Save label"}
                </button>
                {labelValue !== null && (
                  <button
                    type="button"
                    className="btn-secondary"
                    data-testid="label-clear"
                    disabled={labelPending !== null}
                    onClick={handleClearLabel}
                  >
                    {labelPending === "clear" ? "Clearing…" : "Clear label"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary"
                  data-testid="label-cancel"
                  disabled={labelPending !== null}
                  onClick={closeLabelEditor}
                >
                  Cancel
                </button>
              </div>
              {labelTooLong && (
                <p className="text-error" role="alert" data-testid="label-too-long">
                  Label must be {CONTRACT_LIMITS.MAX_METADATA_LABEL_BYTES} bytes or fewer.
                </p>
              )}
              {labelError && (
                <p className="text-error" role="alert" data-testid="label-error">
                  {labelError}
                </p>
              )}
            </div>
          ) : (
            <div className="subscription-card__label-row">
              <p className="subscription-card__label" data-testid="subscription-label">
                {labelValue ?? "No label set"}
              </p>
              <button
                type="button"
                className="btn-secondary subscription-card__label-edit"
                data-testid="label-edit"
                onClick={openLabelEditor}
              >
                {labelValue === null ? "Add label" : "Edit label"}
              </button>
            </div>
          )}
          {!labelEditing && labelStatus && (
            <p className="text-sm" role="status" data-testid="label-status">
              {labelStatus}
            </p>
          )}
        </div>
        <SubscriptionStatusBadge
          active={active}
          paused={paused}
          isInTrial={cardState.isInTrial}
        />
      </div>

      {active && cardState.trialEndTimestamp !== null && (
        <div className="trial-badge-row" data-testid="trial-badge-row">
          <TrialBadge trialEndTimestamp={cardState.trialEndTimestamp} />
        </div>
      )}

      {active && (
        <div className="allowance-health-row">
          <span className="text-sm text-muted">Allowance:</span>
          <AllowanceHealthBadge
            health={cardState.allowanceHealth}
            loading={cardState.allowanceLoading}
            onClick={() => setShowAllowanceModal(true)}
          />
        </div>
      )}

      <div className={`subscription-rows${isMobile ? " subscription-rows--mobile" : ""}`}>
        <div className={`subscription-row${isMobile ? " subscription-row--stacked" : ""}`}>
          <span className="subscription-row__label">Merchant</span>
          <div className="merchant-row">
            <span className="merchant-row__address">
              {`${merchant.slice(0, 8)}…${merchant.slice(-6)}`}
            </span>
            <CopyButton text={merchant} ariaLabel="Copy merchant address" />
          </div>
        </div>
        <StackedRow
          label="Amount"
          value={displayCurrentAmount(amount)}
          isMobile={isMobile}
        />
        <StackedRow label="Interval" value={formatInterval(interval)} isMobile={isMobile} />
        <div className={`subscription-row${isMobile ? " subscription-row--stacked" : ""}`}>
          <span className="subscription-row__label">
            {paused || cardState.scheduledResumeAt
              ? "Status"
              : cardState.isInTrial
                ? "First charge"
                : "Next charge"}
          </span>
          <span className="subscription-row__value">
            {active ? (
              paused || cardState.scheduledResumeAt ? (
                cardState.scheduledResumeAt ? (
                  <span data-testid="scheduled-resume">
                    Auto-resumes{" "}
                    <span data-testid="auto-resume-date">
                      {formatDateTime(new Date(cardState.scheduledResumeAt * 1000))}
                    </span>
                  </span>
                ) : (
                  <span className="badge badge-warning" aria-label="Subscription is paused">
                    Paused
                  </span>
                )
              ) : (
                <NextChargeCountdown nextChargeTimestamp={last_charged + interval} />
              )
            ) : (
              "—"
            )}
          </span>
        </div>
      </div>

      {active && cardState.healthUnhealthy && (
        <p
          className="text-sm"
          data-testid="health-action-warning"
          role="status"
          style={{ color: "var(--color-danger-text)", marginBottom: "var(--space-3)" }}
        >
          {cardState.healthBlocksActions
            ? "Subscription is unhealthy. Pause and cancel remain available; pay and charge may fail."
            : "Subscription needs attention before the next charge."}
        </p>
      )}

      <SubscriptionActions
        active={active}
        paused={paused}
        healthUnhealthy={cardState.healthUnhealthy}
        pausePending={cardState.pauseTx.state === "pending"}
        pauseUntilPending={cardState.pauseUntilTx.state === "pending"}
        resumePending={cardState.resumeTx.state === "pending"}
        cancelLoading={cardState.cancelLoading}
        onPause={cardState.handlePause}
        onResume={cardState.handleResume}
        onCancel={cardState.handleCancel}
        onTransfer={() => setShowTransferModal(true)}
      />

      <SubscriptionCardModals
        userKey={userKey}
        amount={BigInt(amount)}
        onSign={onSign}
        showAllowanceModal={showAllowanceModal}
        showTransferModal={showTransferModal}
        onCloseAllowance={() => setShowAllowanceModal(false)}
        onAllowanceSuccess={() => {
          setShowAllowanceModal(false);
          cardState.refreshAllowance();
        }}
        onCloseTransfer={() => setShowTransferModal(false)}
        onTransferSuccess={() => {
          setShowTransferModal(false);
          addToast("Subscription transferred successfully.", "success");
          onRefresh();
        }}
      />

      {active && (
        <SubscriptionHealthWidget
          userKey={userKey}
          showSimulateCharge={showSimulateCharge}
          onHealthChange={cardState.handleHealthChange}
          onSimulateResult={onSimulateResult}
        />
      )}

      <SubscriptionCardStatus
        status={status}
        isError={pauseFailed || cardState.cancelError !== null}
        error={pauseFailed ? cardState.pauseError : cardState.cancelError}
        health={cardState.subHealth}
        onIncreaseAllowance={() => setShowAllowanceModal(true)}
      />
    </div>
  );
}
