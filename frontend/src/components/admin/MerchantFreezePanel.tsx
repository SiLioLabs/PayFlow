/**
 * MerchantFreezePanel — admin controls for freezing and unfreezing merchants
 * with optional reason display.
 */
import React, { useState } from "react";
import {
  buildFreezeMerchantTx,
  buildUnfreezeMerchantTx,
  getMerchantFreezeReason,
} from "../../stellar";
import { isValidStellarAddress } from "../../utils/addressValidation";
import { friendlyError } from "../../utils/errors";
import { useI18n } from "../../i18n";

interface Props {
  adminKey: string;
  onSign: (xdr: string) => Promise<string>;
  isAdmin: boolean;
}

export default function MerchantFreezePanel({ adminKey, onSign, isAdmin }: Props) {
  const { t } = useI18n();
  const [merchantAddress, setMerchantAddress] = useState("");
  const [freezeReason, setFreezeReason] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [checkReason, setCheckReason] = useState("");
  const [displayReason, setDisplayReason] = useState<string | null>(null);
  const [checkingReason, setCheckingReason] = useState(false);

  const handleFreeze = async () => {
    if (!merchantAddress.trim() || !isValidStellarAddress(merchantAddress.trim())) {
      setActionStatus(t("admin.freeze.invalidAddressError"));
      return;
    }

    if (freezeReason.trim() && new TextEncoder().encode(freezeReason.trim()).length > 128) {
      setActionStatus(t("admin.freeze.reasonTooLongError"));
      return;
    }

    setActionPending(true);
    setActionStatus(null);
    try {
      const xdr = await buildFreezeMerchantTx(
        adminKey,
        merchantAddress.trim(),
        freezeReason.trim() || null
      );
      const hash = await onSign(xdr);
      setActionStatus(t("admin.freeze.frozenSuccess", { hash: hash.slice(0, 12) }));
      setMerchantAddress("");
      setFreezeReason("");
    } catch (err) {
      const msg = t("admin.freeze.errorPrefix", {
        message: friendlyError(err instanceof Error ? err.message : String(err)),
      });
      setActionStatus(msg);
    } finally {
      setActionPending(false);
    }
  };

  const handleUnfreeze = async () => {
    if (!merchantAddress.trim() || !isValidStellarAddress(merchantAddress.trim())) {
      setActionStatus(t("admin.freeze.invalidAddressError"));
      return;
    }

    setActionPending(true);
    setActionStatus(null);
    try {
      const xdr = await buildUnfreezeMerchantTx(adminKey, merchantAddress.trim());
      const hash = await onSign(xdr);
      setActionStatus(t("admin.freeze.unfrozenSuccess", { hash: hash.slice(0, 12) }));
      setMerchantAddress("");
    } catch (err) {
      const msg = t("admin.freeze.errorPrefix", {
        message: friendlyError(err instanceof Error ? err.message : String(err)),
      });
      setActionStatus(msg);
    } finally {
      setActionPending(false);
    }
  };

  const handleCheckReason = async () => {
    if (!checkReason.trim() || !isValidStellarAddress(checkReason.trim())) {
      setDisplayReason(t("admin.freeze.invalidAddress"));
      return;
    }

    setCheckingReason(true);
    setDisplayReason(null);
    try {
      const reason = await getMerchantFreezeReason(adminKey, checkReason.trim());
      setDisplayReason(reason || t("admin.freeze.notFrozen"));
    } catch (err) {
      setDisplayReason(
        t("admin.freeze.errorPrefix", {
          message: friendlyError(err instanceof Error ? err.message : String(err)),
        })
      );
    } finally {
      setCheckingReason(false);
    }
  };

  return (
    <div className="merchant-freeze-panel" data-testid="merchant-freeze-panel">
      <h3 className="text-lg font-semibold mb-4">{t("admin.freeze.title")}</h3>

      {!isAdmin && (
        <div className="network-warning mb-4" role="alert">
          <span>🔒</span>
          <span>{t("admin.freeze.adminRequired")}</span>
        </div>
      )}

      <div className="form-group">
        <label className="form-label">{t("admin.freeze.merchantAddressLabel")}</label>
        <input
          type="text"
          className="input"
          value={merchantAddress}
          onChange={(e) => setMerchantAddress(e.target.value)}
          placeholder={t("admin.freeze.merchantAddressPlaceholder")}
          disabled={!isAdmin || actionPending}
        />
      </div>

      <div className="form-group">
        <label className="form-label">{t("admin.freeze.reasonLabel")}</label>
        <input
          type="text"
          className="input"
          value={freezeReason}
          onChange={(e) => setFreezeReason(e.target.value)}
          placeholder={t("admin.freeze.reasonPlaceholder")}
          disabled={!isAdmin || actionPending}
          maxLength={128}
        />
        <span className="text-xs text-muted">
          {t("admin.freeze.reasonByteCounter", {
            count: new TextEncoder().encode(freezeReason).length,
          })}
        </span>
      </div>

      <div className="flex gap-2 mb-4">
        <button
          className="btn-primary"
          onClick={handleFreeze}
          disabled={!isAdmin || actionPending}
        >
          {actionPending ? t("admin.freeze.processing") : t("admin.freeze.freezeButton")}
        </button>
        <button
          className="btn-secondary"
          onClick={handleUnfreeze}
          disabled={!isAdmin || actionPending}
        >
          {t("admin.freeze.unfreezeButton")}
        </button>
      </div>

      {actionStatus && (
        <p className={`form-status mb-4${actionStatus.startsWith("Error") ? " text-error" : ""}`}>
          {actionStatus}
        </p>
      )}

      <hr className="my-6" />

      <h4 className="text-md font-semibold mb-3">{t("admin.freeze.checkReasonTitle")}</h4>
      <div className="form-group">
        <input
          type="text"
          className="input"
          value={checkReason}
          onChange={(e) => setCheckReason(e.target.value)}
          placeholder={t("admin.freeze.checkReasonPlaceholder")}
        />
      </div>
      <button
        className="btn-secondary mb-3"
        onClick={handleCheckReason}
        disabled={checkingReason}
      >
        {checkingReason ? t("admin.freeze.checking") : t("admin.freeze.checkReasonButton")}
      </button>

      {displayReason && (
        <p className="text-sm" style={{ color: displayReason.startsWith("Error") ? "var(--color-danger)" : "inherit" }}>
          {displayReason}
        </p>
      )}
    </div>
  );
}
