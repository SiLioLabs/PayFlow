import React, { useState, useEffect, useRef, lazy, Suspense, useCallback } from "react";
import { buildCancelTx, buildPayPerUseTx, buildCancelAndRefundProratedTx, buildSkipNextChargeTx, getSubscription } from "../stellar";
import { friendlyError } from "../utils/errors";
import SubscriptionCard from "./SubscriptionCard";
import SubscriptionCardSkeleton from "./Skeleton";
import ErrorBoundary from "./ErrorBoundary";

// Lazy-load SubscriptionHistory so it is excluded from the main chunk (Issue #445).
const SubscriptionHistory = lazy(() => import("./SubscriptionHistory"));
import PayPerUseForm from "./PayPerUseForm";
import ConfirmModal from "./ConfirmModal";
import RefundDialog from "./RefundDialog";
import SkipChargeDialog from "./SkipChargeDialog";
import DailyLimitCard from "./DailyLimitCard";
import DailyLimitModal from "./DailyLimitModal";
import IncreaseAllowanceModal from "./IncreaseAllowanceModal";
import AllowanceDisplay from "./AllowanceDisplay";
import ToastContainer from "./Toast";
import { useSubscription } from "../hooks/useSubscription";
import { usePolling } from "../hooks/usePolling";
import { useToast } from "../hooks/useToast";
import { useRpcHealth } from "../hooks/useRpcHealth";
import { useTransaction } from "../hooks/useTransaction";
import { STROOPS_PER_XLM } from "../constants";

interface Props {
  userKey: string;
  onSign: (xdr: string) => Promise<string>;
  refreshTrigger: number;
  announce: (message: string) => void;
  onCancelled?: () => void;
  onPayPerUse?: (amount: bigint) => void;
}

export default function Dashboard({ userKey, onSign, refreshTrigger, announce, onCancelled, onPayPerUse }: Props) {
  const { subscription: sub, loading, refresh } = useSubscription(userKey, refreshTrigger);
  const { toasts, addToast, removeToast } = useToast();
  const { status: rpcStatus, latencyMs: rpcLatency, error: rpcError } = useRpcHealth();
  const cancelTx = useTransaction();
  const ppuTx = useTransaction();
  const refundTx = useTransaction();
  const skipChargeTx = useTransaction();
  const [showConfirm, setShowConfirm] = useState(false);
  const [showRefundDialog, setShowRefundDialog] = useState(false);
  const [showSkipChargeDialog, setShowSkipChargeDialog] = useState(false);
  const [refundAmount, setRefundAmount] = useState<string>("0");
  const [showDailyLimit, setShowDailyLimit] = useState(false);
  const [showIncreaseAllowance, setShowIncreaseAllowance] = useState(false);
  const [allowanceRefresh, setAllowanceRefresh] = useState(0);
  const [dailyLimitRefresh, setDailyLimitRefresh] = useState(0);
  const ppuInputRef = useRef<HTMLInputElement>(null);

  usePolling({ callback: refresh, interval: 30000, enabled: !!sub?.active });

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      ) {
        return;
      }

      if (key === "x" && sub?.active && !showConfirm) {
        e.preventDefault();
        setShowConfirm(true);
      }

      if (key === "p" && sub?.active) {
        e.preventDefault();
        ppuInputRef.current?.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [sub?.active, showConfirm]);

  // Calculate prorated refund amount
  const calculateProratedRefund = useCallback(() => {
    if (!sub) return 0n;
    
    const now = Math.floor(Date.now() / 1000);
    const lastCharged = sub.last_charged;
    const interval = sub.interval;
    const amount = BigInt(sub.amount);

    if (interval === 0) return 0n;

    const elapsed = BigInt(now - lastCharged);
    const intervalBig = BigInt(interval);
    const prorated = (elapsed * amount) / intervalBig;

    return prorated > amount ? amount : prorated;
  }, [sub]);

  const handleShowCancelAndRefund = async () => {
    if (!sub) return;
    
    try {
      const prorated = calculateProratedRefund();
      setRefundAmount(prorated.toString());
      setShowRefundDialog(true);
    } catch (e) {
      addToast(`Error calculating refund: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  };

  const performCancelAndRefund = async () => {
    setShowRefundDialog(false);
    announce("Transaction submitted");
    try {
      const hash = await refundTx.submit(async () => {
        const xdr = await buildCancelAndRefundProratedTx(userKey);
        return onSign(xdr);
      });
      addToast("Cancelled with refund.", "success", hash);
      announce("Transaction confirmed");
      onCancelled?.();
      refresh();
    } catch (e: unknown) {
      const msg = `Error: ${friendlyError(e instanceof Error ? e.message : String(e))}`;
      addToast(msg, "error");
      announce(msg);
    }
  };

  const handleShowSkipCharge = () => {
    if (!sub) return;
    setShowSkipChargeDialog(true);
  };

  const performSkipCharge = async () => {
    setShowSkipChargeDialog(false);
    announce("Transaction submitted");
    try {
      const hash = await skipChargeTx.submit(async () => {
        const xdr = await buildSkipNextChargeTx(userKey);
        return onSign(xdr);
      });
      addToast("Next charge skipped!", "success", hash);
      announce("Transaction confirmed");
      refresh();
    } catch (e: unknown) {
      const msg = `Error: ${friendlyError(e instanceof Error ? e.message : String(e))}`;
      addToast(msg, "error");
      announce(msg);
    }
  };

  async function performCancel() {
    setShowConfirm(false);
    announce("Transaction submitted");
    try {
      const hash = await cancelTx.submit(async () => {
        const xdr = await buildCancelTx(userKey);
        return onSign(xdr);
      });
      addToast("Cancelled.", "success", hash);
      announce("Transaction confirmed");
      onCancelled?.();
      refresh();
    } catch (e: unknown) {
      const msg = `Error: ${friendlyError(e instanceof Error ? e.message : String(e))}`;
      addToast(msg, "error");
      announce(msg);
    }
  }

  const handlePayPerUse = useCallback(async (stroops: bigint) => {
    announce("Transaction submitted");
    try {
      const hash = await ppuTx.submit(async () => {
        const xdr = await buildPayPerUseTx(userKey, stroops);
        return onSign(xdr);
      });
      addToast("Paid!", "success", hash);
      announce("Transaction confirmed");
      onPayPerUse?.(stroops);
    } catch (e: unknown) {
      const msg = `Error: ${friendlyError(e instanceof Error ? e.message : String(e))}`;
      addToast(msg, "error");
      announce(msg);
    }
  }, [userKey, onSign, announce, addToast, onPayPerUse, ppuTx]);

  if (loading)
    return (
      <>
        {rpcStatus === "degraded" && (
          <div className="network-warning network-warning--degraded" role="alert">
            <span>⚠️</span>
            <span>RPC connection degraded: Latency is high ({rpcLatency}ms)</span>
          </div>
        )}
        {rpcStatus === "unreachable" && rpcError && (
          <div className="network-warning" role="alert">
            <span>⚠️</span>
            <span>RPC endpoint unreachable: {rpcError}</span>
          </div>
        )}
        <SubscriptionCardSkeleton />
      </>
    );

  const cancelPending = cancelTx.status === "pending";
  const ppuPending = ppuTx.status === "pending";

  return (
    <div className="dashboard">
      {rpcStatus === "degraded" && (
        <div className="network-warning network-warning--degraded" role="alert">
          <span>⚠️</span>
          <span>RPC connection degraded: Latency is high ({rpcLatency}ms)</span>
        </div>
      )}
      {rpcStatus === "unreachable" && rpcError && (
        <div className="network-warning" role="alert">
          <span>⚠️</span>
          <span>RPC endpoint unreachable: {rpcError}</span>
        </div>
      )}
      {!sub ? (
        <div className="card">
          <p className="no-sub-text">No active subscription found.</p>
        </div>
      ) : (
        <>
          <SubscriptionCard
            subscription={sub}
            userKey={userKey}
            onCancel={() => setShowConfirm(true)}
            onCancelAndRefund={handleShowCancelAndRefund}
            onSkipCharge={handleShowSkipCharge}
            onPause={onSign}
            onRefresh={refresh}
          />

          {cancelPending && (
            <p className="status-text status-text--pending">Confirming cancellation…</p>
          )}

          {refundTx.status === "pending" && (
            <p className="status-text status-text--pending">Processing refund…</p>
          )}

          {skipChargeTx.status === "pending" && (
            <p className="status-text status-text--pending">Skipping charge…</p>
          )}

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
                    Increase Allowance
                  </button>
                </div>
                <DailyLimitCard
                  userKey={userKey}
                  refreshTrigger={dailyLimitRefresh}
                  onOpen={() => setShowDailyLimit(true)}
                />

              </div>

              <ErrorBoundary>
                <Suspense fallback={<SubscriptionCardSkeleton />}>
                  <SubscriptionHistory userKey={userKey} />
                </Suspense>
              </ErrorBoundary>
              <PayPerUseForm ref={ppuInputRef} onPay={handlePayPerUse} loading={ppuPending} />
              {ppuPending && (
                <p className="status-text status-text--pending">Confirming payment…</p>
              )}
            </>
          )}
        </>
      )}

      <ToastContainer toasts={toasts} onRemove={removeToast} />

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

      {showConfirm && (
        <ConfirmModal
          message="Are you sure you want to cancel your subscription? This cannot be undone."
          onConfirm={performCancel}
          onCancel={() => setShowConfirm(false)}
        />
      )}

      {showRefundDialog && sub && (
        <RefundDialog
          refundAmount={refundAmount}
          refundType="prorated"
          paidBy="merchant"
          subscriber={userKey}
          merchant={sub.merchant}
          onConfirm={performCancelAndRefund}
          onCancel={() => setShowRefundDialog(false)}
          loading={refundTx.status === "pending"}
        />
      )}

      {showSkipChargeDialog && sub && (
        <SkipChargeDialog
          currentNextCharge={sub.last_charged + sub.interval}
          subscriptionAmount={sub.amount}
          subscriptionInterval={sub.interval}
          onConfirm={performSkipCharge}
          onCancel={() => setShowSkipChargeDialog(false)}
          loading={skipChargeTx.status === "pending"}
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
