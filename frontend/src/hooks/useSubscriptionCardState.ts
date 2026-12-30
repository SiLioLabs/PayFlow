import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildCancelTx,
  buildSkipNextChargeTx,
  getAllowance,
  getPauseUntil,
  getTrialEnd,
  isSubscriptionHealthy,
  subscriptionHasWarnings,
} from "../stellar";
import type { SubscriptionHealth } from "../stellar";
import type { Subscription } from "../types";
import { usePauseResume } from "./usePauseResume";
import { useSubscriptionSync } from "./useSubscriptionSync";
import { useToast } from "./useToast";
import { computeAllowanceHealth } from "../components/SubscriptionStatusBadge";
import { formatDateTime } from "../utils/format";
import { friendlyError } from "../utils/errors";

interface UseSubscriptionCardStateOptions {
  subscription: Subscription;
  userKey: string;
  onSign: (xdr: string) => Promise<string>;
  onRefresh: () => void;
  onCancelled?: () => void;
  onHealthChange?: (health: SubscriptionHealth | null) => void;
}

/**
 * Aggregates allowance, trial end, scheduled resume, cancel and pause/resume
 * state for a single subscription card, exposing derived health flags and
 * action handlers to the card component.
 *
 * @param options - Configuration for the card state hook.
 * @param options.subscription - The subscription being displayed.
 * @param options.userKey - The connected user's public key.
 * @param options.onSign - Signs a transaction XDR and returns the signed XDR.
 * @param options.onRefresh - Called to refresh subscription data after mutations.
 * @param options.onCancelled - Optional callback invoked after a successful cancel.
 * @param options.onHealthChange - Optional callback invoked when health changes.
 * @returns The card state (allowance health, trial/resume timestamps, cancel and
 * pause/resume status, health flags) plus handlers (`refreshAllowance`,
 * `handleCancel`, `handlePause`, `handleResume`, `handleHealthChange`).
 *
 * @remarks
 * Side effects: performs `getAllowance`, `getPauseUntil` and `getTrialEnd` RPC
 * calls on mount/state changes, submits cancel/pause/resume transactions via
 * `useSubscriptionSync` and `usePauseResume`, and shows error toasts on cancel
 * failure.
 *
 * @example
 * ```tsx
 * const card = useSubscriptionCardState({
 *   subscription,
 *   userKey,
 *   onSign: signTransaction,
 *   onRefresh: refetch,
 * });
 * ```
 */
export function useSubscriptionCardState({
  subscription,
  userKey,
  onSign,
  onRefresh,
  onCancelled,
  onHealthChange,
}: UseSubscriptionCardStateOptions) {
  const { amount, active, paused } = subscription;
  const { mutate } = useSubscriptionSync(userKey);
  const { addToast } = useToast();
  const { pause, pauseUntil, resume, pauseTx, pauseUntilTx, resumeTx } = usePauseResume(
    userKey,
    onSign,
    onRefresh
  );

  const [allowance, setAllowance] = useState<bigint | null>(null);
  const [allowanceLoading, setAllowanceLoading] = useState(true);
  const [trialEndTimestamp, setTrialEndTimestamp] = useState<number | null>(null);
  const [scheduledResumeAt, setScheduledResumeAt] = useState<number | null>(null);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [skipLoading, setSkipLoading] = useState(false);
  const skipSubmittingRef = useRef(false);
  const [cancelStatus, setCancelStatus] = useState("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [subHealth, setSubHealth] = useState<SubscriptionHealth | null>(null);
  const pauseSubmittingRef = useRef(false);
  const cancelSubmittingRef = useRef(false);

  const refreshAllowance = useCallback(() => {
    setAllowanceLoading(true);
    getAllowance(userKey)
      .then(setAllowance)
      .catch(() => setAllowance(null))
      .finally(() => setAllowanceLoading(false));
  }, [userKey]);

  useEffect(() => {
    if (!active) return;
    refreshAllowance();
  }, [active, refreshAllowance]);

  useEffect(() => {
    if (!active) return;
    getTrialEnd(userKey)
      .then((timestamp) => {
        if (timestamp === null) {
          setTrialEndTimestamp(null);
          return;
        }
        const timestampSeconds = Number(timestamp);
        const nowSeconds = Math.floor(Date.now() / 1000);
        setTrialEndTimestamp(timestampSeconds > nowSeconds ? timestampSeconds : null);
      })
      .catch(() => setTrialEndTimestamp(null));
  }, [userKey, active]);

  useEffect(() => {
    if (!active || !paused) {
      setScheduledResumeAt(null);
      return;
    }

    let cancelled = false;
    getPauseUntil(userKey)
      .then((expiry) => {
        if (!cancelled) setScheduledResumeAt(expiry);
      })
      .catch(() => {
        if (!cancelled) setScheduledResumeAt(null);
      });
    return () => {
      cancelled = true;
    };
  }, [userKey, active, paused]);

  const handleCancel = async () => {
    if (cancelSubmittingRef.current) return false;
    cancelSubmittingRef.current = true;
    setCancelLoading(true);
    setCancelStatus("");
    try {
      await mutate(
        "cancel",
        async () => {
          const xdr = await buildCancelTx(userKey);
          return onSign(xdr);
        },
        { active: false }
      );
      setCancelStatus("Cancelled successfully.");
      setCancelError(null);
      onCancelled?.();
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      setCancelError(message);
      setCancelStatus(message);
      addToast(`Error: ${message}`, "error");
      return false;
    } finally {
      cancelSubmittingRef.current = false;
      setCancelLoading(false);
    }
  };

  const handleSkipCharge = async (): Promise<boolean> => {
    if (skipSubmittingRef.current) return false;
    skipSubmittingRef.current = true;
    setSkipLoading(true);
    try {
      const xdr = await buildSkipNextChargeTx(userKey);
      const hash = await onSign(xdr);
      addToast("Next charge skipped.", "success", hash);
      onRefresh();
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      addToast(`Error: ${friendlyError(message)}`, "error");
      return false;
    } finally {
      skipSubmittingRef.current = false;
      setSkipLoading(false);
    }
  };

  const handlePause = async (expirySeconds: number | null): Promise<boolean> => {
    if (pauseSubmittingRef.current) return false;
    pauseSubmittingRef.current = true;
    try {
      if (expirySeconds !== null) {
        await pauseUntil(BigInt(expirySeconds));
        setScheduledResumeAt(expirySeconds);
      } else {
        await pause();
        setScheduledResumeAt(null);
      }
      return true;
    } catch {
      return false;
    } finally {
      pauseSubmittingRef.current = false;
    }
  };

  const handleResume = async () => {
    try {
      await resume();
    } catch {
      // The transaction hook retains the failure reason for the status display.
    }
  };

  const handleHealthChange = (health: SubscriptionHealth | null) => {
    setSubHealth(health);
    onHealthChange?.(health);
  };

  let pauseStatus = "";
  if (pauseTx.state === "pending" || pauseUntilTx.state === "pending") {
    pauseStatus = "Pausing…";
  } else if (pauseTx.state === "success") {
    pauseStatus = "Paused successfully.";
  } else if (pauseUntilTx.state === "success") {
    pauseStatus = scheduledResumeAt
      ? `Paused until ${formatDateTime(new Date(scheduledResumeAt * 1000))}.`
      : "Paused successfully.";
  } else if (pauseTx.state === "failed") {
    pauseStatus = pauseTx.error || "Failed to pause";
  } else if (pauseUntilTx.state === "failed") {
    pauseStatus = pauseUntilTx.error || "Failed to pause";
  } else if (resumeTx.state === "pending") {
    pauseStatus = "Resuming…";
  } else if (resumeTx.state === "success") {
    pauseStatus = "Resumed successfully.";
  } else if (resumeTx.state === "failed") {
    pauseStatus = resumeTx.error || "Failed to resume";
  }

  const hasPauseError =
    pauseTx.state === "failed" ||
    pauseUntilTx.state === "failed" ||
    resumeTx.state === "failed";
  const pauseError = pauseTx.error || pauseUntilTx.error || resumeTx.error;
  const healthUnhealthy = subHealth != null && subscriptionHasWarnings(subHealth);

  return {
    allowanceHealth: computeAllowanceHealth(allowance, BigInt(amount)),
    allowanceLoading,
    refreshAllowance,
    trialEndTimestamp,
    isInTrial: trialEndTimestamp !== null && trialEndTimestamp > Math.floor(Date.now() / 1000),
    scheduledResumeAt,
    cancelLoading,
    skipLoading,
    cancelStatus,
    cancelError,
    pauseTx,
    pauseUntilTx,
    resumeTx,
    pauseStatus,
    hasPauseError,
    pauseError,
    subHealth,
    healthUnhealthy,
    healthBlocksActions: subHealth != null && !isSubscriptionHealthy(subHealth),
    handleCancel,
    handleSkipCharge,
    handlePause,
    handleResume,
    handleHealthChange,
  };
}
