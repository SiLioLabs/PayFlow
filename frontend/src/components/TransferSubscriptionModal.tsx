import React, { useCallback, useMemo, useRef, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { buildTransferSubscriptionTx } from "../stellar";
import { friendlyError } from "../utils/errors";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { useDirtyPreroute } from "../hooks/useDirtyPreroute";
import { useI18n } from "../i18n";
import AddressBook from "./AddressBook";

interface Props {
  userKey: string;
  onSign: (xdr: string) => Promise<string>;
  onClose: () => void;
  onSuccess: () => void;
}

const CHECKLIST_KEYS = [
  "cards.transfer.checklist.verified",
  "cards.transfer.checklist.recipientAuthorize",
  "cards.transfer.checklist.irreversible",
] as const;

export default function TransferSubscriptionModal({ userKey, onSign, onClose, onSuccess }: Props) {
  const { t } = useI18n();
  const [targetAddress, setTargetAddress] = useState("");
  const [showAddressBook, setShowAddressBook] = useState(false);
  const [checklist, setChecklist] = useState<boolean[]>(CHECKLIST_KEYS.map(() => false));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  const isDirty = targetAddress.trim() !== "" || checklist.some(Boolean);
  const confirmLeave = useDirtyPreroute(isDirty && !submitting);

  const handleClose = useCallback(() => {
    if (!confirmLeave()) return;
    onClose();
  }, [confirmLeave, onClose]);

  useFocusTrap(modalRef, true, handleClose);

  const trimmedTarget = targetAddress.trim();
  const trimmedSelf = userKey.trim();
  const isValidFormat = trimmedTarget.length > 0 && StrKey.isValidEd25519PublicKey(trimmedTarget);
  const isSelf = trimmedTarget.length > 0 && trimmedTarget === trimmedSelf;

  const addressError = useMemo(() => {
    if (trimmedTarget.length === 0) return null;
    if (!isValidFormat) return t("cards.transfer.errors.invalidAddress");
    if (isSelf) return t("cards.transfer.errors.selfTransfer");
    return null;
  }, [trimmedTarget, isValidFormat, isSelf, t]);

  const allChecked = checklist.every(Boolean);
  const canConfirm = isValidFormat && !isSelf && allChecked && !submitting;

  const toggleChecklistItem = (index: number) => {
    setChecklist((prev) => prev.map((checked, i) => (i === index ? !checked : checked)));
  };

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setSubmitting(true);
    setError(null);
    try {
      const xdr = await buildTransferSubscriptionTx(userKey, trimmedTarget);
      await onSign(xdr);
      onSuccess();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      setError(friendlyError(message));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={handleClose} role="presentation">
      <div
        ref={modalRef}
        className="modal-card card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-subscription-title"
      >
        <h3 id="transfer-subscription-title">{t("cards.transfer.title")}</h3>
        <p>{t("cards.transfer.description")}</p>

        <div className="form-group">
          <label htmlFor="transfer-address-input" className="form-label">
            {t("cards.transfer.targetAddressLabel")}
          </label>
          <input
            id="transfer-address-input"
            type="text"
            placeholder={t("cards.transfer.targetAddressPlaceholder")}
            value={targetAddress}
            onChange={(e) => setTargetAddress(e.target.value)}
            disabled={submitting}
            data-testid="transfer-address-input"
            aria-invalid={addressError ? true : undefined}
            aria-describedby={addressError ? "transfer-address-error" : undefined}
          />
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => setShowAddressBook(true)}
          disabled={submitting}
          data-testid="transfer-address-book-button"
        >
          {t("cards.transfer.chooseFromAddressBook")}
        </button>
        {addressError && (
          <p id="transfer-address-error" className="text-error" role="alert">
            {addressError}
          </p>
        )}

        <fieldset className="form-group">
          <legend className="form-label">{t("cards.transfer.checklistLegend")}</legend>
          {CHECKLIST_KEYS.map((key, index) => (
            <label key={key} className="checklist-item">
              <input
                type="checkbox"
                checked={checklist[index]}
                onChange={() => toggleChecklistItem(index)}
                disabled={submitting}
                data-testid={`transfer-checklist-item-${index}`}
              />
              {t(key)}
            </label>
          ))}
        </fieldset>

        <p className="text-sm text-muted">{t("cards.transfer.warning")}</p>

        {error && (
          <p className="text-error" role="alert">
            {error}
          </p>
        )}

        <div className="modal-actions">
          <button
            className="btn-secondary"
            onClick={handleClose}
            disabled={submitting}
            data-testid="transfer-cancel-button"
          >
            {t("cards.transfer.cancel")}
          </button>
          <button
            className="btn-danger"
            onClick={handleConfirm}
            disabled={!canConfirm}
            data-testid="transfer-confirm-button"
          >
            {submitting ? t("cards.transfer.transferring") : t("cards.transfer.confirm")}
          </button>
        </div>
      </div>

      {showAddressBook && (
        <AddressBook
          onSelect={(address) => setTargetAddress(address)}
          onClose={() => setShowAddressBook(false)}
        />
      )}
    </div>
  );
}
