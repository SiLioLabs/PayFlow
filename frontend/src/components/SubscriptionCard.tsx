import React, { useState } from "react";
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
import { BILLING_INTERVALS } from "../constants";
import { useResponsive } from "../hooks/useResponsive";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import { useSubscriptionCardState } from "../hooks/useSubscriptionCardState";
import { useToast } from "../hooks/useToast";
import { useI18n } from "../i18n";
import type { ChargeSimResult, SubscriptionHealth } from "../stellar";
import type { Subscription } from "../types";
import { formatDateTime } from "../utils/format";

export { computeAllowanceHealth, TrialBadge } from "./SubscriptionStatusBadge";
export type { AllowanceHealth } from "./SubscriptionStatusBadge";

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