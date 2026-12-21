import React, { useState, useRef, useCallback, useEffect, lazy, Suspense } from "react";
import {
  buildPayPerUseTx,
  buildPayPerUseSubscriptionTx,
  buildPayPerUseToTx,
  getDailyLimit,
  getDailySpent,
  getDayStart,
  ChargeSimResult,
  chargeSimBlocksPay,
  payBlockedReason,
  payWarningReason,
  subscriptionHealthBlocksPay,
  SubscriptionHealth,
  isArchivedError,
} from "../stellar";
import { friendlyError } from "../utils/errors";
import SubscriptionCard from "./SubscriptionCard";
import SubscriptionCardSkeleton from "./Skeleton";
import ErrorBoundary from "./ErrorBoundary";
import ErrorRecovery from "./ErrorRecovery";
import NotificationCentre from "./NotificationCentre";
import SubscriberRecoveryPanel from "./SubscriberRecoveryPanel";
import SubscribeForm from "./SubscribeForm";

// Lazy-load SubscriptionHistory so it is excluded from the main chunk (Issue #445).
const SubscriptionHistory = lazy(() => import("./SubscriptionHistory"));
import PayPerUseForm from "./PayPerUseForm";
import DailyLimitCard from "./DailyLimitCard";
import DailyLimitModal from "./DailyLimitModal";
import IncreaseAllowanceModal from "./IncreaseAllowanceModal";
import AllowanceDisplay from "./AllowanceDisplay";
import ReferralPanel from "./ReferralPanel";
import ToastContainer from "./Toast";
import EventFeed from "./EventFeed";
import SubscriptionExport from "./SubscriptionExport";
import LastUpdated from "./LastUpdated";
import { getCacheUpdatedAt } from "../services/rpcCache";
import { useSubscriptionSync } from "../hooks/useSubscriptionSync";
import { usePolling } from "../hooks/usePolling";
import { useToast } from "../hooks/useToast";
import { useRpcHealth } from "../hooks/useRpcHealth";
import { useTransaction } from "../hooks/useTransaction";
import { useResponsive } from "../hooks/useResponsive";
import { useRegisterShortcuts } from "../context/ShortcutRegistry";
import { useI18n } from "../i18n";

interface Props {
  userKey: string;
  onSign: (xdr: string) => Promise<string>;
  refreshTrigger: number;
  announce: (message: string) => void;
  onCancelled?: () => void;
  onPayPerUse?: (amount: bigint) => void;
  isPaused?: boolean;
  /** When true, wallet mutations are disabled because the browser is offline. */
  isOffline?: boolean;
}

export default function Dashboard({
  userKey,
  onSign,
  refreshTrigger,
  announce,
  onCancelled,
  onPayPerUse,
  isPaused = false,
  isOffline = false,
}: Props) {
  const {
    subscription: sub,
    subscriptions,
    loading,
    error,
    refresh,
  } = useSubscriptionSync(userKey, refreshTrigger, true);
  const { t } = useI18n();
  const { subscription: sub, loading, error, refresh } = useSubscriptionSync(userKey, refreshTrigger);
  const { toasts, addToast, removeToast, pauseToast, resumeToast } = useToast();
  const { status: rpcStatus, latencyMs: rpcLatency, error: rpcError } = useRpcHealth();
  const { isMobile } = useResponsive();
  const ppuTx = useTransaction();
  const [subHealth, setSubHealth] = useState<SubscriptionHealth | null>(null);
  const [simResult, setSimResult] = useState<ChargeSimResult | null>(null);
  const [showDailyLimit, setShowDailyLimit] = useState(false);
  const [showIncreaseAllowance, setShowIncreaseAllowance] = useState(false);
  const [allowanceRefresh, setAllowanceRefresh] = useState(0);
  const [dailyLimitRefresh, setDailyLimitRefresh] = useState(0);
  const ppuInputRef = useRef<HTMLInputElement>(null);
  const [dailyLimit, setDailyLimit] = useState<bigint | null>(null);
  const [dailySpent, setDailySpent] = useState<bigint | null>(null);
  const [dayStart, setDayStart] = useState<bigint | null>(null);
  const [dailyLimitLoading, setDailyLimitLoading] = useState(false);
  const [showAdditionalForm, setShowAdditionalForm] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadLimitForForm() {
      if (!sub?.active) return;
      setDailyLimitLoading(true);
      try {
        const [limit, spent, start] = await Promise.all([
          getDailyLimit(userKey),
          getDailySpent(userKey),
          getDayStart(userKey),
        ]);
        if (!cancelled) {
          setDailyLimit(limit);
          setDailySpent(spent);
          setDayStart(start);
        }
      } catch {
        if (!cancelled) {
          setDailyLimit(null);
          setDailySpent(null);
          setDayStart(null);
        }
      } finally {
        if (!cancelled) setDailyLimitLoading(false);
      }
    }
    loadLimitForForm();
    return () => {
      cancelled = true;
    };
  }, [userKey, sub?.active, dailyLimitRefresh, ppuTx.status]);

  usePolling({ callback: refresh, interval: 30000, enabled: !!sub?.active });

  useRegisterShortcuts(
    sub?.active
      ? [
          {
            key: "p",
            description: t("dashboard.shortcuts.focusPayPerUse"),
            action: () => {
              ppuInputRef.current?.focus();
            },
          },
        ]
      : []
  );

  const handlePayPerUse = useCallback(
    async (stroops: bigint, recipient?: string, subscriptionId?: number) => {
      if (isOffline) {
        announce(t("dashboard.offlineWalletActions"));
        return;
      }
      announce(t("dashboard.transactionSubmitted"));
      try {
        const hash = await ppuTx.submit(async () => {
          const xdr =
            subscriptionId && subscriptionId > 0
              ? await buildPayPerUseSubscriptionTx(userKey, subscriptionId, stroops)
              : recipient
                ? await buildPayPerUseToTx(userKey, stroops, recipient)
                : await buildPayPerUseTx(userKey, stroops);
          return onSign(xdr);
        });
        addToast(t("dashboard.paid"), "success", hash);
        announce(t("dashboard.transactionConfirmed"));
        onPayPerUse?.(stroops);
      } catch (e: unknown) {
        const msg = t("common.errorWithMessage", {
          message: friendlyError(e instanceof Error ? e.message : String(e)),
        });
        addToast(msg, "error");
        announce(msg);
      }
    },
    [userKey, onSign, announce, addToast, onPayPerUse, ppuTx, isOffline, t]
  );

  if (loading)
    return (
      <>
        {rpcStatus === "degraded" && (
          <div className="network-warning network-warning--degraded" role="alert">
            <span>⚠️</span>
            <span>{t("dashboard.rpcDegraded", { latency: rpcLatency })}</span>
          </div>
        )}
        {rpcStatus === "unreachable" && rpcError && (
          <div className="network-warning" role="alert">
            <span>⚠️</span>
            <span>{t("dashboard.rpcUnreachable", { error: rpcError })}</span>
          </div>
        )}
        <SubscriptionCardSkeleton />
      </>
    );

  const ppuPending = ppuTx.status === "pending";

  return (
    <div className={`dashboard${isMobile ? " dashboard--mobile" : ""}`}>
      <div className="flex-between mb-4">
        <div>
          <h2 className="text-xl font-bold">{t("dashboard.title")}</h2>
        </div>
        <LastUpdated 
          timestamp={getCacheUpdatedAt(`getSubscription:${userKey}`)} 
          onRefresh={refresh} 
        />
      </div>

      {rpcStatus === "degraded" && (
        <div className="network-warning network-warning--degraded" role="alert">
          <span>⚠️</span>
          <span>{t("dashboard.rpcDegraded", { latency: rpcLatency })}</span>
        </div>
      )}
      {rpcStatus === "unreachable" && rpcError && (
        <div className="network-warning" role="alert">
          <span>⚠️</span>
          <span>{t("dashboard.rpcUnreachable", { error: rpcError })}</span>
        </div>
      )}
      {showAdditionalForm ? (
        <SubscribeForm
          userKey={userKey}
          onSign={onSign}
          onSuccess={() => {
            setShowAdditionalForm(false);
            refresh();
          }}
          announce={announce}
          additional
          isPaused={isPaused}
          isOffline={isOffline}
        />
      ) : subscriptions.length === 0 ? (
        <>
          {error && isArchivedError(error) ? (
            <SubscriberRecoveryPanel
              userKey={userKey}
              subscriptionError={error}
              onSign={onSign}
              onRestored={refresh}
            />
          ) : error ? (
            <div
              className="card mb-3"
              role="alert"
              data-testid="subscription-error"
              style={{ borderColor: "var(--color-danger)" }}
            >
              <p className="text-sm text-error mb-2">
                {t("dashboard.loadError", { message: friendlyError(error) })}
              </p>
              <button type="button" className="btn-secondary" onClick={() => void refresh()}>
                {t("common.retry")}
              </button>
            </div>
          ) : (
            <div className="card">
              <p className="no-sub-text">{t("dashboard.noSubscription")}</p>
            </div>
          )}
        </>
      ) : subscriptions.length > 1 || subscriptions.some((item) => (item.id ?? 0) > 0) ? (
        <>
          <div className="flex-between mb-4">
            <h3 className="text-lg font-semibold">Your Subscriptions</h3>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowAdditionalForm(true)}
            >
              Create additional
            </button>
          </div>
          {subscriptions.map((subscription) => {
            const id = subscription.id ?? 0;
            return (
              <div key={id} data-testid={`subscription-${id}`}>
                <SubscriptionCard
                  subscription={subscription}
                  userKey={userKey}
                  onSign={onSign}
                  onRefresh={refresh}
                  onCancelled={onCancelled}
                  showSimulateCharge={false}
                  subscriptionId={id}
                  isAdditional={id > 0}
                />
                {subscription.active && (
                  <PayPerUseForm
                    onPay={(stroops, recipient) =>
                      handlePayPerUse(stroops, recipient, id)
                    }
                    loading={ppuPending}
                    isPaused={isPaused}
                    disabled={isOffline}
                    disabledReason={
                      isOffline ? "You're offline. Wallet actions are unavailable." : undefined
                    }
                  />
                )}
              </div>
            );
          })}
        </>
      ) : sub ? (
        <>
          <ErrorBoundary section="Subscription Card">
            <SubscriptionCard
              subscription={sub}
              userKey={userKey}
              onSign={onSign}
              onRefresh={refresh}
              onCancelled={onCancelled}
              showSimulateCharge={sub.active}
              onHealthChange={setSubHealth}
              onSimulateResult={setSimResult}
            />
          </ErrorBoundary>

          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowAdditionalForm(true)}
          >
            Create additional subscription
          </button>

          {sub.active && (
            <>
              <div className="card allowance-card">
                <div className="allowance-card__row">
                  <AllowanceDisplay
                    userKey={userKey}
                    subscriptionAmount={BigInt(sub.amount)}
                    refreshTrigger={allowanceRefresh}
                  />
                  <button className="btn-secondary" onClick={() => setShowIncreaseAllowance(true)}>
                    {t("dashboard.increaseAllowance")}
                  </button>
                </div>
                <DailyLimitCard
                  userKey={userKey}
                  refreshTrigger={dailyLimitRefresh}
                  onOpen={() => setShowDailyLimit(true)}
                />
              </div>

              <ErrorBoundary section="Subscription History">
                <Suspense fallback={<SubscriptionCardSkeleton />}>
                  <SubscriptionHistory userKey={userKey} label={sub?.label ?? null} />
                </Suspense>
              </ErrorBoundary>

              {/* Real-time contract event feed (Issue #46) */}
              <EventFeed
                address={userKey}
                eventName="charged"
                title={t("dashboard.recentCharges")}
                maxEvents={25}
              />
              <ErrorBoundary section="Event Feed">
                <EventFeed
                  address={userKey}
                  eventName="charged"
                  title="My Recent Charges"
                  maxEvents={25}
                />
              </ErrorBoundary>

              <ErrorBoundary section="Notification Centre">
                <NotificationCentre userKey={userKey} />
              </ErrorBoundary>

              {/* Subscription export (Issue #48) */}
              {sub && (
                <div className="card">
                  <div className="flex-between mb-4">
                    <div>
                      <h3 className="text-lg font-semibold">{t("dashboard.exportTitle")}</h3>
                      <p className="text-sm text-muted">
                        {t("dashboard.exportDescription")}
                      </p>
                    </div>
                  </div>
                  <SubscriptionExport
                    data={[
                      {
                        subscriber: userKey,
                        merchant: sub.merchant,
                        amount_stroops: sub.amount,
                        interval_seconds: sub.interval,
                        last_charged: sub.last_charged,
                        active: sub.active,
                        paused: sub.paused,
                        trial_duration: sub.trial_duration ?? 0,
                        label: sub.label ?? "",
                      },
                    ]}
                    filename={`subscription-${userKey.slice(0, 8)}`}
                    label={t("dashboard.exportButton")}
                  />
                </div>
              )}

              <PayPerUseForm
                ref={ppuInputRef}
                onPay={handlePayPerUse}
                loading={ppuPending}
                isPaused={isPaused}
                disabled={
                  isOffline ||
                  subscriptionHealthBlocksPay(subHealth) ||
                  chargeSimBlocksPay(simResult)
                }
                disabledReason={
                  isOffline
                    ? t("dashboard.offlineWalletActions")
                    : (payBlockedReason(subHealth, simResult) ?? undefined)
                }
                warningReason={payWarningReason(subHealth, simResult) ?? undefined}
                dailyLimit={dailyLimit}
                dailySpent={dailySpent}
                dayActive={dayStart !== null}
                isLimitLoading={dailyLimitLoading}
              />
              {ppuPending && (
                <p className="status-text status-text--pending">{t("dashboard.confirmingPayment")}</p>
              )}
              <ErrorRecovery
                error={ppuTx.error}
                onIncreaseAllowance={() => setShowIncreaseAllowance(true)}
                onViewDailyLimit={() => setShowDailyLimit(true)}
                dailyLimit={sub.amount}
                health={subHealth}
                simulateResult={simResult}
              />
              <ErrorBoundary section="Merchant Subscriber Table">
                <ReferralPanel publicKey={userKey} merchant={sub.merchant} />
              </ErrorBoundary>
            </>
          )}
        </>
      ) : null}

      <ToastContainer
        toasts={toasts}
        onRemove={removeToast}
        onPause={pauseToast}
        onResume={resumeToast}
        isPaused={isPaused}
      />

      {showDailyLimit && sub?.active && (
        <DailyLimitModal
          userKey={userKey}
          onSign={onSign}
          onClose={() => setShowDailyLimit(false)}
          onSuccess={() => {
            setShowDailyLimit(false);
            setDailyLimitRefresh((value) => value + 1);
          }}
          announce={announce}
        />
      )}

      {showIncreaseAllowance && sub?.active && (
        <IncreaseAllowanceModal
          userKey={userKey}
          subscriptionAmount={BigInt(sub.amount)}
          onSign={onSign}
          onClose={() => setShowIncreaseAllowance(false)}
          onSuccess={() => {
            setShowIncreaseAllowance(false);
            setAllowanceRefresh((value) => value + 1);
            refresh();
          }}
          announce={announce}
        />
      )}
    </div>
  );
}
