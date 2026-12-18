import React, { useEffect } from "react";
import { formatXlm } from "../utils/format";
import { STROOPS_PER_XLM } from "../constants";

interface Props {
  currentNextCharge: number; // timestamp
  subscriptionAmount: string; // in stroops
  subscriptionInterval: number; // seconds
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return date.toLocaleString();
}

function calculateNewNextCharge(
  currentNextCharge: number,
  interval: number
): number {
  return currentNextCharge + interval;
}

export default function SkipChargeDialog({
  currentNextCharge,
  subscriptionAmount,
  subscriptionInterval,
  onConfirm,
  onCancel,
  loading = false,
}: Props) {
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onCancel();
      }
    }

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onCancel]);

  const newNextCharge = calculateNewNextCharge(currentNextCharge, subscriptionInterval);
  const amountXlm = (Number(subscriptionAmount) / STROOPS_PER_XLM).toFixed(2);

  // Format interval display
  const getIntervalLabel = (seconds: number): string => {
    if (seconds >= 2592000) return `${Math.round(seconds / 2592000)}mo`;
    if (seconds >= 604800) return `${Math.round(seconds / 604800)}w`;
    if (seconds >= 86400) return `${Math.round(seconds / 86400)}d`;
    return `${seconds}s`;
  };

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-card card" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Skip Next Charge</h3>
        <p className="modal-description">
          Skip one billing cycle to pause charges without cancelling your
          subscription. You'll still have access, and charges will resume after
          the skipped period.
        </p>

        <div className="skip-charge-details">
          <div className="skip-charge-row">
            <span className="skip-charge-label">Amount per period:</span>
            <span className="skip-charge-amount">{amountXlm} XLM</span>
          </div>

          <div className="skip-charge-row">
            <span className="skip-charge-label">Billing interval:</span>
            <span className="skip-charge-value">
              {getIntervalLabel(subscriptionInterval)}
            </span>
          </div>

          <div className="skip-charge-divider"></div>

          <div className="skip-charge-row">
            <span className="skip-charge-label">Next charge was scheduled:</span>
            <span className="skip-charge-value">
              {formatTimestamp(currentNextCharge)}
            </span>
          </div>

          <div className="skip-charge-row highlight">
            <span className="skip-charge-label">New next charge date:</span>
            <span className="skip-charge-value new-date">
              {formatTimestamp(newNextCharge)}
            </span>
          </div>
        </div>

        <p className="skip-charge-info">
          ℹ️ Your subscription remains active. The charge will resume on the
          new next-charge date.
        </p>

        <div className="modal-actions">
          <button className="btn-secondary" onClick={onCancel} disabled={loading}>
            Cancel
          </button>
          <button className="btn-primary" onClick={onConfirm} disabled={loading}>
            {loading ? "Processing..." : "Skip Charge"}
          </button>
        </div>
      </div>
    </div>
  );
}
