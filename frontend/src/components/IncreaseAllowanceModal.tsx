import React, { useEffect, useMemo, useState, useRef, useCallback } from "react";
import { buildApproveTx, getAllowance, getRequiredAllowance, TOKEN_CONTRACT_ID, CONTRACT_ID } from "../stellar";
import { useToast } from "../hooks/useToast";
import ToastContainer from "./Toast";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import { useI18n } from "../i18n";
import StroopInput from "./StroopInput";

interface Props {
  userKey: string;
  subscriptionAmount: bigint;
  onSign: (xdr: string) => Promise<string>;
  onClose: () => void;
  onSuccess: () => void;
  announce: (message: string) => void;
}

export default function IncreaseAllowanceModal({
  userKey,
  subscriptionAmount,
  onSign,
  onClose,
  onSuccess,
  announce,
}: Props) {
  const [currentAllowance, setCurrentAllowance] = useState<bigint | null>(null);
  const [amountStroops, setAmountStroops] = useState<bigint | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toasts, addToast, removeToast, pauseToast, resumeToast } = useToast();
  const { displayCurrentAmount } = useAmountDisplay();
  const { t } = useI18n();
  const modalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(modalRef, true, onClose);

  const handleAmountChange = useCallback((val: bigint | null) => {
    setAmountStroops(val);
    setError(null);
  }, []);

  const tokenContractId = TOKEN_CONTRACT_ID;
  const recommendedAllowance = useMemo(
    () => getRecommendedAllowance(subscriptionAmount, currentAllowance),
    [subscriptionAmount, currentAllowance]
  );

  useEffect(() => {
    async function loadAllowance() {
      try {
        const allowance = await getAllowance(userKey);
        setCurrentAllowance(allowance);
        try {
          const req = await getRequiredAllowance(userKey, 6);
          if (req !== null && req > 0n) {
            setAmountStroops(req > allowance ? req : allowance + subscriptionAmount);
          } else {
            setAmountStroops(getRecommendedAllowance(subscriptionAmount, allowance));
          }
        } catch {
          setAmountStroops(getRecommendedAllowance(subscriptionAmount, allowance));
        }
      } catch {
        setCurrentAllowance(0n);
        setAmountStroops(getRecommendedAllowance(subscriptionAmount, 0n));
      }
    }

    loadAllowance();
  }, [userKey, subscriptionAmount]);

  async function handleSubmit() {
    setError(null);
    if (amountStroops === null) {
      setError(t("wallet.allowance.errors.enterAmount"));
      return;
    }

    if (!tokenContractId) {
      setError(t("wallet.allowance.errors.tokenContractNotConfigured"));
      return;
    }

    if (!CONTRACT_ID) {
      setError(t("wallet.allowance.errors.contractNotConfigured"));
      return;
    }

    setSubmitting(true);
    announce(t("wallet.allowance.announce.submitting"));

    try {
      const xdr = await buildApproveTx(userKey, tokenContractId, CONTRACT_ID, amountStroops);
      const hash = await onSign(xdr);
      addToast(t("wallet.allowance.toast.approved", { hash: hash.slice(0, 12) }), "success");
      announce(t("wallet.allowance.announce.updated"));
      onSuccess();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : t("wallet.allowance.errors.approveFailed");
      setError(message);
      addToast(t("wallet.allowance.toast.error", { message }), "error");
      announce(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose} role="presentation">
      <div
        ref={modalRef}
        className="modal-card card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="increase-allowance-title"
      >
        <h3 id="increase-allowance-title">{t("wallet.allowance.title")}</h3>
        <p>
          {t("wallet.allowance.currentAllowance")}{" "}
          <strong>{displayCurrentAmount(currentAllowance ?? 0n)}</strong>.
        </p>
        <p>
          {t("wallet.allowance.recommendedApproval")}{" "}
          <strong>{displayCurrentAmount(recommendedAllowance)}</strong>.
        </p>
        <p>
          {t("wallet.allowance.estimatedCycles")}{" "}
          <strong>{Math.floor(Number(amountStroops || 0n) / Number(subscriptionAmount))}</strong>.
        </p>
        <StroopInput
          id="increase-allowance-amount"
          label={t("wallet.allowance.totalAllowanceLabel")}
          onChange={handleAmountChange}
          disabled={submitting}
          initialValue={recommendedAllowance}
          isInvalid={Boolean(error)}
          ariaDescribedBy={error ? "increase-allowance-error" : undefined}
        />
        {error && (
          <p id="increase-allowance-error" className="text-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button className="btn-secondary" onClick={onClose} disabled={submitting}>
            {t("wallet.allowance.cancel")}
          </button>
          <button className="btn-primary" onClick={handleSubmit} disabled={submitting}>
            {submitting ? t("wallet.allowance.approving") : t("wallet.allowance.approveIncrease")}
          </button>
        </div>

        <ToastContainer
          toasts={toasts}
          onRemove={removeToast}
          onPause={pauseToast}
          onResume={resumeToast}
        />
      </div>
    </div>
  );
}

function getRecommendedAllowance(
  subscriptionAmount: bigint,
  currentAllowance: bigint | null
): bigint {
  const remainingCyclesTarget = 6n;
  const target = subscriptionAmount * remainingCyclesTarget;
  if (currentAllowance === null || currentAllowance < subscriptionAmount) {
    return target;
  }
  return target > currentAllowance ? target : currentAllowance + subscriptionAmount;
}
