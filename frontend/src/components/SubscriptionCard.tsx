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
import { useI18n } from "../i18n";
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
  subscriptionId?: number;
  isAdditional?: boolean;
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
  subscriptionId,
  isAdditional = false,
}: SubscriptionCardProps) {
  const { merchant, amount, interval, last_charged, active, paused } = subscription;
  const { isMobile } = useResponsive();
  const { displayCurrentAmount } = useAmountDisplay();
  const { addToast } = useToast();
  const { t } = useI18n();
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
    subscriptionId,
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
          <h2 className="subscription-card__title">
            {isAdditional ? `Subscription #${subscriptionId}` : "Your Subscription"}
          </h2>
          <h2 className="subscription-card__title">{t("cards.title")}</h2>
          {subscription.label && <p className="subscription-card__label">{subscription.label}</p>}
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
          <span className="text-sm text-muted">{t("cards.allowance")}</span>
          <AllowanceHealthBadge
            health={cardState.allowanceHealth}
            loading={cardState.allowanceLoading}
            onClick={() => setShowAllowanceModal(true)}
          />
        </div>
      )}

      <div className={`subscription-rows${isMobile ? " subscription-rows--mobile" : ""}`}>
        <div className={`subscription-row${isMobile ? " subscription-row--stacked" : ""}`}>
          <span className="subscription-row__label">{t("cards.merchant")}</span>
          <div className="merchant-row">
            <span className="merchant-row__address">
              {`${merchant.slice(0, 8)}…${merchant.slice(-6)}`}
            </span>
            <CopyButton text={merchant} ariaLabel={t("cards.copyMerchantAddress")} />
          </div>
        </div>
        <StackedRow
          label={t("cards.amount")}
          value={displayCurrentAmount(amount)}
          isMobile={isMobile}
        />
        <StackedRow label="Interval" value={formatInterval(interval)} isMobile={isMobile} />
        {subscription.terms?.max_cycles !== undefined &&
          subscription.terms?.max_cycles !== null && (
            <StackedRow
              label="Remaining cycles"
              value={String(
                Math.max(
                  0,
                  subscription.terms.max_cycles - subscription.terms.charges_made
                )
              )}
              isMobile={isMobile}
            />
          )}
        {subscription.terms?.end_at !== undefined &&
          subscription.terms?.end_at !== null && (
            <StackedRow
              label="End date"
              value={formatDateTime(new Date(subscription.terms.end_at * 1000))}
              isMobile={isMobile}
            />
          )}
        <StackedRow label={t("cards.interval")} value={formatInterval(interval)} isMobile={isMobile} />
        <div className={`subscription-row${isMobile ? " subscription-row--stacked" : ""}`}>
          <span className="subscription-row__label">
            {paused || cardState.scheduledResumeAt
              ? t("cards.status")
              : cardState.isInTrial
                ? t("cards.firstCharge")
                : t("cards.nextCharge")}
          </span>
          <span className="subscription-row__value">
            {active ? (
              paused || cardState.scheduledResumeAt ? (
                cardState.scheduledResumeAt ? (
                  <span data-testid="scheduled-resume">
                    {t("cards.autoResumes")}{" "}
                    <span data-testid="auto-resume-date">
                      {formatDateTime(new Date(cardState.scheduledResumeAt * 1000))}
                    </span>
                  </span>
                ) : (
                  <span className="badge badge-warning" aria-label={t("cards.pausedAriaLabel")}>
                    {t("cards.paused")}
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
            ? t("cards.healthBlocksActionsWarning")
            : t("cards.healthNeedsAttentionWarning")}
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
        showLegacyActions={!isAdditional}
      />

      {!isAdditional && <SubscriptionCardModals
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
          addToast(t("cards.transferSuccess"), "success");
          onRefresh();
        }}
      />}

      {active && !isAdditional && (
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