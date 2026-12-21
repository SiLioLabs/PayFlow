import React from "react";
import AdminRepairPanel from "../components/admin/AdminRepairPanel";
import ProtocolStatsPanel from "../components/admin/ProtocolStatsPanel";
import MerchantFreezePanel from "../components/admin/MerchantFreezePanel";
import PendingUpgradePanel from "../components/admin/PendingUpgradePanel";
import BatchPausePanel from "../components/admin/BatchPausePanel";
import BatchWhitelistPanel from "../components/admin/BatchWhitelistPanel";
import LimitsPanel from "../components/admin/LimitsPanel";
import AdminTransferPanel from "../components/admin/AdminTransferPanel";

import FeeAdminPanel from "../components/admin/FeeAdminPanel";
import OperatorAdminPanel from "../components/admin/OperatorAdminPanel";
import { useAdmin } from "../hooks/useAdmin";
import Spinner from "../components/Spinner";
import { useI18n } from "../i18n";
import ErrorBoundary from "../components/ErrorBoundary";

interface Props {
  publicKey: string;
  onSign: (xdr: string) => Promise<string>;
  gatePassed?: boolean;
}

export default function AdminDashboard({ publicKey, onSign, gatePassed = true }: Props) {
  const { t } = useI18n();
  const { isAdmin, isPendingAdmin, adminAddress, pendingAdminAddress, loading, refresh } =
    useAdmin(publicKey);

  const effectiveAdmin = isAdmin && gatePassed;

  return (
    <div className="dashboard admin-dashboard">
      <header className="flex-between mb-6">
        <div>
          <h2 className="text-xl font-bold">{t("admin.dashboard.title")}</h2>
          <p className="text-sm text-muted">{t("admin.dashboard.subtitle")}</p>
        </div>
      </header>

      {loading ? (
        <div className="flex gap-2 items-center text-muted" role="status">
          <Spinner size="sm" />
          <span>{t("admin.dashboard.loading")}</span>
        </div>
      ) : (
        <p className="text-sm text-muted mb-6">
          {isAdmin
            ? t("admin.dashboard.authorized", { address: adminAddress?.slice(0, 8) })
            : isPendingAdmin
            ? t("admin.dashboard.pendingAdmin", { address: pendingAdminAddress?.slice(0, 8) })
            : t("admin.dashboard.readOnly")}
        </p>
      )}

      <div className="card admin-dashboard__section mb-4">
        <ErrorBoundary section="AdminRepairPanel">
          <AdminRepairPanel adminKey={publicKey} onSign={onSign} gatePassed={gatePassed} />
        </ErrorBoundary>
        <ErrorBoundary section="ProtocolStatsPanel">
          <ProtocolStatsPanel callerKey={publicKey} />
        </ErrorBoundary>
      </div>

      <div className="card admin-dashboard__section mb-4">
        <ErrorBoundary section="MerchantFreezePanel">
          <MerchantFreezePanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
        </ErrorBoundary>
        <ErrorBoundary section="PendingUpgradePanel">
          <PendingUpgradePanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
        </ErrorBoundary>
      </div>

      <div
        className="card admin-dashboard__section mb-4"
        style={{ opacity: effectiveAdmin ? 1 : 0.6 }}
        aria-disabled={!effectiveAdmin}
      >
        {!effectiveAdmin && !loading && (
          <div className="network-warning mb-4" role="alert">
            <span>🔒</span>
            <span>{t("admin.dashboard.feeAccessRequired")}</span>
          </div>
        )}
        <ErrorBoundary section="FeeAdminPanel">
          <FeeAdminPanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
        </ErrorBoundary>
      </div>

      <div
        className="card admin-dashboard__section mb-4"
        style={{ opacity: effectiveAdmin ? 1 : 0.6 }}
        aria-disabled={!effectiveAdmin}
      >
        {!effectiveAdmin && !loading && (
          <div className="network-warning mb-4" role="alert">
            <span>🔒</span>
            <span>Admin access required to manage the operator role and keeper tip.</span>
          </div>
        )}
        <OperatorAdminPanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
      </div>

      <div
        className="card admin-dashboard__section mb-4"
        style={{ opacity: effectiveAdmin ? 1 : 0.6 }}
        aria-disabled={!effectiveAdmin}
      >
        {!effectiveAdmin && !loading && (
          <div className="network-warning mb-4" role="alert">
            <span>🔒</span>
            <span>Admin access required to use batch operations.</span>
            <span>{t("admin.dashboard.batchAccessRequired")}</span>
          </div>
        )}
        <ErrorBoundary section="BatchPausePanel">
          <BatchPausePanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
        </ErrorBoundary>
      </div>

      <div
        className="card admin-dashboard__section mb-4"
        style={{ opacity: effectiveAdmin ? 1 : 0.6 }}
        aria-disabled={!effectiveAdmin}
      >
        {!effectiveAdmin && !loading && (
          <div className="network-warning mb-4" role="alert">
            <span>🔒</span>
            <span>{t("admin.dashboard.whitelistAccessRequired")}</span>
          </div>
        )}
        <ErrorBoundary section="BatchWhitelistPanel">
          <BatchWhitelistPanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
        </ErrorBoundary>
      </div>

      <div
        className="card admin-dashboard__section mb-4"
        style={{ opacity: effectiveAdmin ? 1 : 0.6 }}
        aria-disabled={!effectiveAdmin}
      >
        {!effectiveAdmin && !loading && (
          <div className="network-warning mb-4" role="alert">
            <span>🔒</span>
            <span>Admin access required to change protocol limits and fee bounds.</span>
          </div>
        )}
        <LimitsPanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
      </div>

      <div className="card admin-dashboard__section">
        <ErrorBoundary section="AdminTransferPanel">
          <AdminTransferPanel
            publicKey={publicKey}
            onSign={onSign}
            isAdmin={effectiveAdmin}
            isPendingAdmin={isPendingAdmin}
            adminAddress={adminAddress}
            pendingAdminAddress={pendingAdminAddress}
            onSuccess={refresh}
          />
        </ErrorBoundary>
      </div>
    </div>
  );
}
