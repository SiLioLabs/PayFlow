import React, { useEffect } from "react";
import { formatXlm } from "../utils/format";

interface Props {
  refundAmount: string; // in stroops
  refundType: "last_charge" | "prorated";
  paidBy: "merchant" | "subscriber";
  subscriber?: string;
  merchant?: string;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
}

export default function RefundDialog({
  refundAmount,
  refundType,
  paidBy,
  subscriber,
  merchant,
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

  const refundXlm = formatXlm(BigInt(refundAmount));
  const title =
    refundType === "last_charge"
      ? "Refund Last Charge"
      : "Cancel & Refund Prorated";

  const description =
    refundType === "last_charge"
      ? "Issue a full refund of the last charge to this subscriber."
      : "Cancel the subscription and return the prorated amount for the remaining billing period.";

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-card card" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{title}</h3>
        <p className="modal-description">{description}</p>

        <div className="refund-details">
          <div className="refund-row">
            <span className="refund-label">Refund amount:</span>
            <span className="refund-amount">{refundXlm} XLM</span>
          </div>

          <div className="refund-row">
            <span className="refund-label">Paid by:</span>
            <span className="refund-payer">
              {paidBy === "merchant" ? "Merchant" : "Subscriber"}
            </span>
          </div>

          {subscriber && (
            <div className="refund-row">
              <span className="refund-label">Subscriber:</span>
              <span className="refund-address">{`${subscriber.slice(0, 8)}…${subscriber.slice(-6)}`}</span>
            </div>
          )}

          {merchant && (
            <div className="refund-row">
              <span className="refund-label">Merchant:</span>
              <span className="refund-address">{`${merchant.slice(0, 8)}…${merchant.slice(-6)}`}</span>
            </div>
          )}
        </div>

        <p className="refund-warning">
          {paidBy === "merchant"
            ? "⚠️ Refund will be deducted from merchant's accrued revenue."
            : "⚠️ Subscription will be cancelled after this transaction."}
        </p>

        <div className="modal-actions">
          <button
            className="btn-secondary"
            onClick={onCancel}
            disabled={loading}
          >
            Cancel
          </button>
          <button
            className="btn-primary"
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? "Processing..." : "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}
