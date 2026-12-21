import React, { useCallback, useEffect, useState } from "react";
import {
  getMerchantSubscribers,
  type MerchantSubscriber,
  buildBatchChargeTx,
  simulateBatchCharge,
  type BatchChargeOutcome,
  getMerchantRevenue,
  getMerchantRevenueDays,
  getMerchantFeeRecipient,
  getMerchantMaxPerUse,
  buildSetMerchantFeeRecipientTx,
  buildSetMerchantMaxPerUseTx,
} from "../stellar";
import { StrKey } from "@stellar/stellar-sdk";
import { formatAddress, formatDateTime } from "../utils/format";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import { usePolling } from "../hooks/usePolling";
import { getCacheUpdatedAt } from "../services/rpcCache";
import { useTransaction } from "../hooks/useTransaction";
import { useVirtualList } from "../hooks/useVirtualList";
import { useResponsive } from "../hooks/useResponsive";
import CopyButton from "./CopyButton";
import RefundDialog from "./RefundDialog";
import ToastContainer from "./Toast";
import RevenueSparkline from "./RevenueSparkline";
import EventFeed from "./EventFeed";
import SubscriptionExport from "./SubscriptionExport";
import RevenueExport from "./RevenueExport";
import { MerchantSubscriberSkeleton } from "./Skeleton";
import ErrorRecovery from "./ErrorRecovery";
import LastUpdated from "./LastUpdated";
import { useI18n } from "../i18n";
import ErrorBoundary from "./ErrorBoundary";

const SUBSCRIBER_ROW_HEIGHT = 72;
const SUBSCRIBER_LIST_HEIGHT = 400;

interface Props {
  merchantKey: string;
  onSign: (xdr: string) => Promise<string>;
  refreshTrigger: number;
  isPaused?: boolean;
}

function formatNextCharge(nextChargeAt: number): string {
  return formatDateTime(new Date(nextChargeAt * 1000));
}

export default function MerchantDashboard({
  merchantKey,
  onSign,
  refreshTrigger,
  isPaused = false,
}: Props) {
  const [subscribers, setSubscribers] = useState<MerchantSubscriber[]>([]);
  const [revenue, setRevenue] = useState<bigint>(0n);
  const [revenueHistory, setRevenueHistory] = useState<bigint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feeRecipient, setFeeRecipient] = useState<string | null>(null);
  const [maxPerUse, setMaxPerUse] = useState<bigint | null>(null);
  const [feeRecipientInput, setFeeRecipientInput] = useState("");
  const [maxPerUseInput, setMaxPerUseInput] = useState("");
  const [feeRecipientError, setFeeRecipientError] = useState<string | null>(null);
  const [maxPerUseError, setMaxPerUseError] = useState<string | null>(null);
  const [settingsFeedback, setSettingsFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [settingsPending, setSettingsPending] = useState<"fee" | "max" | null>(null);

  const { t } = useI18n();
  const tx = useTransaction();
  const { isMobile } = useResponsive();
  const { displayCurrentAmount } = useAmountDisplay();
  const [outcomes, setOutcomes] = useState<Record<string, BatchChargeOutcome>>({});
  
  const [showRefundDialog, setShowRefundDialog] = useState(false);
  const [refundAmount, setRefundAmount] = useState<string>("0");
  const [selectedSubscriber, setSelectedSubscriber] = useState<MerchantSubscriber | null>(null);

  const dueSubscribers = subscribers.filter((s) => s.nextChargeAt <= Math.floor(Date.now() / 1000));
  const virtualSubscribers = useVirtualList(
    subscribers,
    SUBSCRIBER_ROW_HEIGHT,
    SUBSCRIBER_LIST_HEIGHT
  );

  const refreshSettings = useCallback(async () => {
    try {
      const [recipient, max] = await Promise.all([
        getMerchantFeeRecipient(merchantKey),
        getMerchantMaxPerUse(merchantKey),
      ]);
      setFeeRecipient(recipient);
      setMaxPerUse(max);
    } catch (e: unknown) {
      console.error("Failed to load merchant settings:", e);
    }
  }, [merchantKey]);

  const refresh = useCallback(async () => {
    setSubscribers((prev) => {
      if (prev.length === 0) setLoading(true);
      return prev;
    });
    setError(null);

    try {
      const [subData, revData] = await Promise.all([
        getMerchantSubscribers(merchantKey),
        getMerchantRevenue(merchantKey),
      ]);
      setSubscribers(subData);
      setRevenue(revData);
      try {
        const dailyRevenue = await getMerchantRevenueDays(merchantKey);
        setRevenueHistory(dailyRevenue.slice(-7).map(({ amount }) => amount));
      } catch (historyError: unknown) {
        setRevenueHistory([]);
        setError(
          historyError instanceof Error ? historyError.message : String(historyError)
        );
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
    await refreshSettings();
  }, [merchantKey, refreshSettings]);

  const handleRefundClick = async (subscriber: MerchantSubscriber) => {
    setSelectedSubscriber(subscriber);
    // Refund is the full last charge amount
    setRefundAmount(subscriber.amount);
    setShowRefundDialog(true);
  };

  const performRefund = async () => {
    if (!selectedSubscriber) return;
    
    setShowRefundDialog(false);
    
    try {
      const hash = await refundTx.submit(async () => {
        const xdr = await buildRefundLastChargeTx(merchantKey, selectedSubscriber.subscriber);
        return onSign(xdr);
      });
      addToast("Refund issued successfully.", "success", hash);
      refresh();
    } catch (e: unknown) {
      const msg = `Error: ${friendlyError(e instanceof Error ? e.message : String(e))}`;
      addToast(msg, "error");
    }
  };

  useEffect(() => {
    refresh();
  }, [refresh, refreshTrigger]);

  usePolling({ callback: refresh, interval: 30000, enabled: true });

  const validateFeeRecipient = (value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) return "Fee recipient address is required.";
    if (!StrKey.isValidEd25519PublicKey(trimmed)) {
      return "Enter a valid Stellar public key (starts with G).";
    }
    return null;
  };

  const validateMaxPerUse = (value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) return "Max per-use amount is required.";
    if (!/^-?\d+$/.test(trimmed)) return "Enter a whole number of stroops.";
    let parsed: bigint;
    try {
      parsed = BigInt(trimmed);
    } catch {
      return "Enter a whole number of stroops.";
    }
    if (parsed <= 0n) return "Amount must be greater than zero.";
    return null;
  };

  const handleFeeRecipientChange = (value: string) => {
    setFeeRecipientInput(value);
    setFeeRecipientError(validateFeeRecipient(value));
    setSettingsFeedback(null);
  };

  const handleMaxPerUseChange = (value: string) => {
    setMaxPerUseInput(value);
    setMaxPerUseError(validateMaxPerUse(value));
    setSettingsFeedback(null);
  };

  const handleSaveFeeRecipient = async () => {
    const validationError = validateFeeRecipient(feeRecipientInput);
    setFeeRecipientError(validationError);
    if (validationError) return;

    setSettingsFeedback(null);
    setSettingsPending("fee");
    try {
      const recipient = feeRecipientInput.trim();
      await tx.submit(async () => {
        return await onSign(await buildSetMerchantFeeRecipientTx(merchantKey, recipient));
      });
      setSettingsFeedback({ type: "success", message: "Fee recipient updated successfully." });
      setFeeRecipientInput("");
      await refreshSettings();
    } catch (e: unknown) {
      setSettingsFeedback({
        type: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSettingsPending(null);
    }
  };

  const handleSaveMaxPerUse = async () => {
    const validationError = validateMaxPerUse(maxPerUseInput);
    setMaxPerUseError(validationError);
    if (validationError) return;

    setSettingsFeedback(null);
    setSettingsPending("max");
    try {
      const amount = BigInt(maxPerUseInput.trim());
      await tx.submit(async () => {
        return await onSign(await buildSetMerchantMaxPerUseTx(merchantKey, amount));
      });
      setSettingsFeedback({ type: "success", message: "Max per-use amount updated successfully." });
      setMaxPerUseInput("");
      await refreshSettings();
    } catch (e: unknown) {
      setSettingsFeedback({
        type: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSettingsPending(null);
    }
  };

  const handleBatchCharge = async () => {
    if (dueSubscribers.length === 0) return;

    const users = dueSubscribers.map((s) => s.subscriber);
    setOutcomes({});

    try {
      // 1. Pre-flight simulation to predict outcomes
      const simulationOutcomes = await simulateBatchCharge(merchantKey, users);
      const outcomeMap: Record<string, BatchChargeOutcome> = {};
      users.forEach((u, i) => {
        outcomeMap[u] = simulationOutcomes[i] || "Failed";
      });
      setOutcomes(outcomeMap);

      // 2. Submit transaction
      await tx.submit(async () => {
        return await onSign(await buildBatchChargeTx(merchantKey, users));
      });

      // 3. Success — refresh list to show updated next charge times
      window.setTimeout(refresh, 2000);
    } catch (e) {
      console.error("Batch charge failed:", e);
    }
  };

  if (loading) {
    return (
      <div className="dashboard">
        <div className="flex-between mb-4">
          <div>
            <h2 className="text-xl font-bold">{t("merchant.dashboardTitle")}</h2>
            <p className="text-sm text-muted">{t("merchant.dashboardSubtitle")}</p>
          </div>
        </div>
        <div className="card merchant-subscriber-card">
          <div className="subscription-rows merchant-subscriber-list">
            <MerchantSubscriberSkeleton />
            <MerchantSubscriberSkeleton />
            <MerchantSubscriberSkeleton />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`dashboard${isMobile ? " dashboard--mobile" : ""}`}>
      <div className="flex-between mb-4">
        <div>
          <h2 className="text-xl font-bold">{t("merchant.dashboardTitle")}</h2>
          <p className="text-sm text-muted">{t("merchant.dashboardSubtitle")}</p>
        </div>
        <LastUpdated
          timestamp={getCacheUpdatedAt(`getMerchantSubscribers:${merchantKey}`)}
          onRefresh={refresh}
        />
      </div>

      <div
        className={`merchant-stats-grid grid gap-4 mb-6${isMobile ? " grid-cols-1" : " grid-cols-2"}`}
      >
        <div className="card">
          <span className="text-sm text-muted block mb-1">Tracked Revenue (Analytics)</span>
          <span className="text-2xl font-bold" data-testid="merchant-total-revenue">{displayCurrentAmount(revenue)}</span>
          <p className="text-xs text-muted mt-2" data-testid="merchant-revenue-settlement-note">
            Revenue is transferred directly to your wallet when each charge settles. This figure is
            an analytics total, not a withdrawable balance; the legacy contract withdrawal method
            attempts to transfer funds held by the contract and is not safe to use.
          <span className="text-sm text-muted block mb-1">{t("merchant.totalRevenue")}</span>
          <span className="text-2xl font-bold" data-testid="merchant-total-revenue">
            {displayCurrentAmount(revenue)}
          </span>
          <p className="text-xs text-muted mt-2">
            {t("merchant.nonCustodialNote")}
          </p>
        </div>
        <div className="card">
          <span className="text-sm text-muted block mb-2">{t("merchant.last7DaysRevenue")}</span>
          <RevenueSparkline history={revenueHistory} />
      <ErrorBoundary section="Revenue summary">
        <div
          className={`merchant-stats-grid grid gap-4 mb-6${isMobile ? " grid-cols-1" : " grid-cols-2"}`}
        >
          <div className="card">
            <span className="text-sm text-muted block mb-1">Total Revenue Earned</span>
            <span className="text-2xl font-bold" data-testid="merchant-total-revenue">
              {displayCurrentAmount(revenue)}
            </span>
            <p className="text-xs text-muted mt-2">
              Non-custodial: Revenue is transferred directly to your wallet upon each charge.
            </p>
          </div>
          <div className="card">
            <span className="text-sm text-muted block mb-2">Last 7 Days Revenue</span>
            <RevenueSparkline history={revenueHistory} />
          </div>
        </div>
      </ErrorBoundary>

      <ErrorBoundary section="Revenue export">
        <RevenueExport merchantKey={merchantKey} totalRevenue={revenue} />
      </ErrorBoundary>

      <div className="card mb-6" data-testid="merchant-settings">
        <h3 className="text-lg font-bold mb-4">Settings</h3>

        {settingsFeedback && (
          <p
            className="text-sm mb-4"
            role="status"
            style={{
              color:
                settingsFeedback.type === "success"
                  ? "var(--color-success)"
                  : "var(--color-danger)",
            }}
          >
            {settingsFeedback.message}
          </p>
        )}

        <div className="mb-6">
          <span className="text-sm text-muted block mb-1">Current Fee Recipient</span>
          <div className="flex items-center gap-2 mb-2">
            <span data-testid="merchant-fee-recipient">
              {feeRecipient ? formatAddress(feeRecipient) : "Not set"}
            </span>
            {feeRecipient && (
              <CopyButton
                text={feeRecipient}
                ariaLabel={`Copy fee recipient address ${feeRecipient}`}
              />
            )}
          </div>
          <label className="text-sm block mb-1" htmlFor="fee-recipient-input">
            New Fee Recipient
          </label>
          <input
            id="fee-recipient-input"
            type="text"
            className="input w-full mb-1"
            placeholder="G..."
            value={feeRecipientInput}
            onChange={(e) => handleFeeRecipientChange(e.target.value)}
            aria-invalid={feeRecipientError ? "true" : undefined}
          />
          {feeRecipientError && (
            <p className="text-xs mb-2" role="alert" style={{ color: "var(--color-danger)" }}>
              {feeRecipientError}
            </p>
          )}
          <button
            className="btn-primary"
            onClick={handleSaveFeeRecipient}
            disabled={
              !!feeRecipientError ||
              feeRecipientInput.trim() === "" ||
              tx.status === "pending" ||
              settingsPending !== null ||
              isPaused
            }
          >
            {settingsPending === "fee" ? "Updating..." : "Update Fee Recipient"}
          </button>
        </div>

        <div>
          <span className="text-sm text-muted block mb-1">Current Max Per Use</span>
          <span className="block mb-2" data-testid="merchant-max-per-use">
            {maxPerUse !== null ? displayCurrentAmount(maxPerUse) : "Not set"}
          </span>
          <label className="text-sm block mb-1" htmlFor="max-per-use-input">
            New Max Per Use (stroops)
          </label>
          <input
            id="max-per-use-input"
            type="text"
            inputMode="numeric"
            className="input w-full mb-1"
            placeholder="e.g. 10000000"
            value={maxPerUseInput}
            onChange={(e) => handleMaxPerUseChange(e.target.value)}
            aria-invalid={maxPerUseError ? "true" : undefined}
          />
          {maxPerUseError && (
            <p className="text-xs mb-2" role="alert" style={{ color: "var(--color-danger)" }}>
              {maxPerUseError}
            </p>
          )}
          <button
            className="btn-primary"
            onClick={handleSaveMaxPerUse}
            disabled={
              !!maxPerUseError ||
              maxPerUseInput.trim() === "" ||
              tx.status === "pending" ||
              settingsPending !== null ||
              isPaused
            }
          >
            {settingsPending === "max" ? "Updating..." : "Update Max Per Use"}
          </button>
        </div>
      </div>

      {error && <ErrorRecovery error={error} />}

      {tx.error && <ErrorRecovery error={tx.error} />}

      <ErrorBoundary section="Subscriber table">
      {subscribers.length === 0 ? (
        <div className="card">
          <p className="no-sub-text">
            {t("merchant.noSubscribers", { address: formatAddress(merchantKey) })}
          </p>
        </div>
      ) : (
        <div className="card merchant-subscriber-card">
          <div className="merchant-subscriber-meta mb-4">
            <h3 className="text-lg font-bold">{t("merchant.activeSubscribers")}</h3>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted">
                {t("merchant.totalCount", { count: subscribers.length })}
              </span>
              {dueSubscribers.length > 0 && (
                <span className="badge badge-warning">
                  {t("merchant.dueCount", { count: dueSubscribers.length })}
                </span>
              )}
            </div>
          </div>

          {dueSubscribers.length > 0 && (
            <div className="mb-6">
              <button
                className="btn-primary w-full"
                onClick={handleBatchCharge}
                disabled={tx.status === "pending" || isPaused}
                aria-label={
                  isPaused ? t("merchant.chargeUnavailableAria") : undefined
                }
              >
                {tx.status === "pending"
                  ? t("merchant.processingBatchCharge")
                  : t("merchant.chargeDueSubscribers", { count: dueSubscribers.length })}
              </button>
              {tx.status === "success" && (
                <p className="text-sm text-center mt-2" style={{ color: "var(--color-success)" }}>
                  {t("merchant.batchChargeSuccess")}
                </p>
              )}
            </div>
          )}

          <div
            className="subscription-rows merchant-subscriber-list"
            onScroll={virtualSubscribers.onScroll}
            style={{ height: SUBSCRIBER_LIST_HEIGHT }}
          >
            <div
              className="merchant-subscriber-list__spacer"
              style={{ height: virtualSubscribers.totalHeight }}
            >
              <div
                className="merchant-subscriber-list__window"
                style={{ transform: `translateY(${virtualSubscribers.offsetY}px)` }}
              >
                {virtualSubscribers.visibleItems.map(({ item: entry, index }) => (
                  <div
                    className={`subscription-row merchant-subscriber-row${
                      index === subscribers.length - 1 ? " merchant-subscriber-row--last" : ""
                    }`}
                    key={entry.subscriber}
                  >
                    <div className="merchant-row">
                      <span className="merchant-row__address">
                        {formatAddress(entry.subscriber)}
                      </span>
                      <CopyButton
                        text={entry.subscriber}
                        ariaLabel={t("merchant.copySubscriberAria", {
                          address: entry.subscriber,
                        })}
                      />
                    </div>
                    <div className="merchant-subscriber-value">
                      <span className="subscription-row__value">
                        {displayCurrentAmount(entry.amount)}
                      </span>
                      <div className="merchant-subscriber-meta-right">
                        <span className="subscription-row__label">
                          {t("merchant.nextCharge", {
                            date: formatNextCharge(entry.nextChargeAt),
                          })}
                        </span>
                        {outcomes[entry.subscriber] && (
                          <span
                            className={`badge badge-${outcomes[entry.subscriber].toLowerCase()}`}
                          >
                            {outcomes[entry.subscriber]}
                          </span>
                        )}
                        <button
                          className="btn-sm btn-secondary"
                          onClick={() => handleRefundClick(entry)}
                          disabled={refundTx.status === "pending"}
                          aria-label="Refund last charge"
                        >
                          Refund
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      </ErrorBoundary>

      {/* Real-time event feed for merchant activity (Issue #46) */}
      <EventFeed
        address={merchantKey}
        eventName="charged"
        title={t("merchant.liveChargeEvents")}
        maxEvents={25}
      />

      {/* Subscriber data export (Issue #48) */}
      {subscribers.length > 0 && (
        <div className="card">
          <div className="flex-between mb-4">
            <div>
              <h3 className="text-lg font-semibold">{t("merchant.exportSubscriberData")}</h3>
              <p className="text-sm text-muted">
                {t("merchant.exportSubscriberDataDescription")}
              </p>
      <ErrorBoundary section="Event feed">
        <EventFeed
          address={merchantKey}
          eventName="charged"
          title="Live Charge Events"
          maxEvents={25}
        />
      </ErrorBoundary>

      {/* Subscriber data export (Issue #48) */}
      {subscribers.length > 0 && (
        <ErrorBoundary section="Subscriber export">
          <div className="card">
            <div className="flex-between mb-4">
              <div>
                <h3 className="text-lg font-semibold">Export Subscriber Data</h3>
                <p className="text-sm text-muted">
                  Download subscriber list for accounting or external reporting.
                </p>
              </div>
            </div>
            <SubscriptionExport
              data={subscribers.map((s) => ({
                subscriber: s.subscriber,
                amount_stroops: s.amount,
                interval_seconds: s.interval,
                last_charged: s.lastCharged,
                next_charge_at: s.nextChargeAt,
              }))}
              filename={`subscribers-${merchantKey.slice(0, 8)}`}
              label="Export Subscribers"
            />
          </div>
          <SubscriptionExport
            data={subscribers.map((s) => ({
              subscriber: s.subscriber,
              amount_stroops: s.amount,
              interval_seconds: s.interval,
              last_charged: s.lastCharged,
              next_charge_at: s.nextChargeAt,
            }))}
            filename={`subscribers-${merchantKey.slice(0, 8)}`}
            label={t("merchant.exportSubscribers")}
          />
        </div>
        </ErrorBoundary>
      )}
    </div>
  );
}
