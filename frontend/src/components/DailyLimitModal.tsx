import React, { useEffect, useState, useRef, useCallback } from "react";
import { buildSetDailyLimitTx, getDailyLimit } from "../stellar";
import { useToast } from "../hooks/useToast";
import ToastContainer from "./Toast";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import { useI18n } from "../i18n";
import StroopInput from "./StroopInput";

interface Props {
  userKey: string;
  onSign: (xdr: string) => Promise<string>;
  onClose: () => void;
  onSuccess: () => void;
  announce: (message: string) => void;
}

export default function DailyLimitModal({ userKey, onSign, onClose, onSuccess, announce }: Props) {
  const [currentLimit, setCurrentLimit] = useState<bigint | null>(null);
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

  useEffect(() => {
    async function loadLimit() {
      try {
        const limit = await getDailyLimit(userKey);
        setCurrentLimit(limit);
        if (limit !== null) {
          setAmountStroops(limit);
        }
      } catch {
        setCurrentLimit(null);
      }
    }

    loadLimit();
  }, [userKey]);

  async function handleSubmit() {
    setError(null);
    if (amountStroops === null) {
      setError(t("cards.dailyLimit.invalidAmount"));
      return;
    }

    setSubmitting(true);
    announce(t("cards.dailyLimit.submittingAnnouncement"));

    try {
      const xdr = await buildSetDailyLimitTx(userKey, amountStroops);
      const hash = await onSign(xdr);
      addToast(t("cards.dailyLimit.updatedToast", { hash: hash.slice(0, 12) }), "success");
      announce(t("cards.dailyLimit.updatedAnnouncement"));
      onSuccess();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : t("cards.dailyLimit.failedError");
      setError(message);
      addToast(t("cards.dailyLimit.errorToast", { message }), "error");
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
        aria-labelledby="daily-limit-title"
      >
        <h3 id="daily-limit-title">{t("cards.dailyLimit.title")}</h3>
        <p>{t("cards.dailyLimit.description")}</p>
        {currentLimit !== null && (
          <p>
            {t("cards.dailyLimit.currentLimit")}{" "}
            <strong>{displayCurrentAmount(currentLimit)}</strong>
          </p>
        )}
        <StroopInput
          id="daily-limit-amount"
          label={t("cards.dailyLimit.inputLabel")}
          onChange={handleAmountChange}
          disabled={submitting}
          initialValue={currentLimit !== null ? currentLimit : undefined}
          isInvalid={Boolean(error)}
          ariaDescribedBy={error ? "daily-limit-error" : undefined}
        />
        {error && (
          <p id="daily-limit-error" className="text-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button className="btn-secondary" onClick={onClose} disabled={submitting}>
            {t("cards.dailyLimit.cancel")}
          </button>
          <button className="btn-primary" onClick={handleSubmit} disabled={submitting}>
            {submitting ? t("cards.dailyLimit.saving") : t("cards.dailyLimit.save")}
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
