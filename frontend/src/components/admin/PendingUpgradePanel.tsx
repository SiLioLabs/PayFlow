/**
 * PendingUpgradePanel — displays pending WASM upgrades and provides admin
 * controls to propose, cancel, and commit upgrades with hash confirmation.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  getPendingUpgrade,
  buildProposeUpgradeTx,
  buildCancelPendingUpgradeTx,
  buildCommitUpgradeTx,
  type PendingUpgrade,
} from "../../stellar";
import { friendlyError } from "../../utils/errors";
import { useI18n } from "../../i18n";

interface Props {
  adminKey: string;
  onSign: (xdr: string) => Promise<string>;
  isAdmin: boolean;
}

export default function PendingUpgradePanel({ adminKey, onSign, isAdmin }: Props) {
  const { t } = useI18n();
  const [pending, setPending] = useState<PendingUpgrade | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showPropose, setShowPropose] = useState(false);
  const [showCommit, setShowCommit] = useState(false);
  const [proposeHash, setProposeHash] = useState("");
  const [commitConfirm, setCommitConfirm] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const [actionStatus, setActionStatus] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await getPendingUpgrade(adminKey);
      setPending(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [adminKey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handlePropose = async () => {
    if (!proposeHash.trim()) {
      setActionStatus(t("admin.upgrade.errorHashRequired"));
      return;
    }

    const cleanHash = proposeHash.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/i.test(cleanHash)) {
      setActionStatus(t("admin.upgrade.errorHashInvalid"));
      return;
    }

    setActionPending(true);
    setActionStatus(null);
    try {
      const xdr = await buildProposeUpgradeTx(adminKey, cleanHash);
      const hash = await onSign(xdr);
      setActionStatus(t("admin.upgrade.proposed", { hash: hash.slice(0, 12) }));
      setProposeHash("");
      setShowPropose(false);
      setTimeout(refresh, 2000);
    } catch (err) {
      const msg = `Error: ${friendlyError(err instanceof Error ? err.message : String(err))}`;
      setActionStatus(msg);
    } finally {
      setActionPending(false);
    }
  };

  const handleCancel = async () => {
    setActionPending(true);
    setActionStatus(null);
    try {
      const xdr = await buildCancelPendingUpgradeTx(adminKey);
      const hash = await onSign(xdr);
      setActionStatus(t("admin.upgrade.cancelled", { hash: hash.slice(0, 12) }));
      setTimeout(refresh, 2000);
    } catch (err) {
      const msg = `Error: ${friendlyError(err instanceof Error ? err.message : String(err))}`;
      setActionStatus(msg);
    } finally {
      setActionPending(false);
    }
  };

  const handleCommit = async () => {
    if (!pending) return;

    const hashPrefix = pending.wasmHash.slice(0, 8);
    if (commitConfirm !== hashPrefix) {
      setActionStatus(t("admin.upgrade.errorConfirmPrefix", { prefix: hashPrefix }));
      return;
    }

    setActionPending(true);
    setActionStatus(null);
    try {
      const xdr = await buildCommitUpgradeTx(adminKey);
      const hash = await onSign(xdr);
      setActionStatus(t("admin.upgrade.committed", { hash: hash.slice(0, 12) }));
      setCommitConfirm("");
      setShowCommit(false);
      setTimeout(refresh, 2000);
    } catch (err) {
      const msg = `Error: ${friendlyError(err instanceof Error ? err.message : String(err))}`;
      setActionStatus(msg);
    } finally {
      setActionPending(false);
    }
  };

  return (
    <div className="pending-upgrade-panel" data-testid="pending-upgrade-panel">
      <div className="flex-between mb-4">
        <h3 className="text-lg font-semibold" style={{ margin: 0 }}>
          {t("admin.upgrade.title")}
        </h3>
        <button
          className="btn-secondary"
          onClick={refresh}
          aria-label={t("admin.upgrade.refreshAria")}
        >
          {t("admin.upgrade.refresh")}
        </button>
      </div>

      {loading && <p className="text-muted">{t("admin.upgrade.loading")}</p>}
      {!loading && error && (
        <p style={{ color: "var(--color-danger)" }} role="alert">
          {t("admin.upgrade.loadFailed", { error })}
        </p>
      )}

      {!loading && !error && !pending && (
        <div>
          <p className="text-sm text-muted mb-4">{t("admin.upgrade.none")}</p>
          {isAdmin && (
            <button className="btn-primary" onClick={() => setShowPropose(true)} disabled={showPropose}>
              {t("admin.upgrade.proposeUpgrade")}
            </button>
          )}
        </div>
      )}

      {!loading && !error && pending && (
        <div>
          <div className="flex-between mb-2">
            <span className="text-sm text-muted">{t("admin.upgrade.wasmHash")}</span>
            <span className="text-sm font-mono">{pending.wasmHash.slice(0, 16)}…</span>
          </div>
          <div className="text-xs text-muted mb-4">
            <p>{t("admin.upgrade.verifyHash")}</p>
            <code>soroban contract install --wasm /path/to/contract.wasm</code>
          </div>

          {isAdmin && (
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={handleCancel} disabled={actionPending}>
                {actionPending ? t("admin.upgrade.cancelling") : t("admin.upgrade.cancel")}
              </button>
              <button className="btn-primary" onClick={() => setShowCommit(true)} disabled={actionPending || showCommit}>
                {t("admin.upgrade.commitUpgrade")}
              </button>
            </div>
          )}
        </div>
      )}

      {showPropose && (
        <div className="modal-overlay" onClick={() => setShowPropose(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>{t("admin.upgrade.proposeUpgrade")}</h3>
            <div className="form-group">
              <label className="form-label">{t("admin.upgrade.wasmHashLabel")}</label>
              <input
                type="text"
                className="input"
                value={proposeHash}
                onChange={(e) => setProposeHash(e.target.value)}
                placeholder={t("admin.upgrade.wasmHashPlaceholder")}
                maxLength={64}
              />
            </div>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setShowPropose(false)}>
                {t("admin.upgrade.cancel")}
              </button>
              <button className="btn-primary" onClick={handlePropose} disabled={actionPending}>
                {actionPending ? t("admin.upgrade.proposing") : t("admin.upgrade.propose")}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCommit && pending && (
        <div className="modal-overlay" onClick={() => setShowCommit(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>{t("admin.upgrade.commitUpgrade")}</h3>
            <p className="text-sm text-muted mb-4">
              {t("admin.upgrade.confirmPrefixPrompt")} <strong>{pending.wasmHash.slice(0, 8)}</strong>
            </p>
            <div className="form-group">
              <input
                type="text"
                className="input"
                value={commitConfirm}
                onChange={(e) => setCommitConfirm(e.target.value)}
                placeholder={t("admin.upgrade.hashPrefixPlaceholder")}
                maxLength={8}
              />
            </div>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setShowCommit(false)}>
                {t("admin.upgrade.cancel")}
              </button>
              <button className="btn-primary" onClick={handleCommit} disabled={actionPending}>
                {actionPending ? t("admin.upgrade.committing") : t("admin.upgrade.commit")}
              </button>
            </div>
          </div>
        </div>
      )}

      {actionStatus && (
        <p className={`form-status mt-4${actionStatus.startsWith("Error") ? " text-error" : ""}`}>
          {actionStatus}
        </p>
      )}
    </div>
  );
}
