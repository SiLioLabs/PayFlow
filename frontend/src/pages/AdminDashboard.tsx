import React from "react";
import AdminRepairPanel from "../components/admin/AdminRepairPanel";
import ProtocolStatsPanel from "../components/admin/ProtocolStatsPanel";
import MerchantFreezePanel from "../components/admin/MerchantFreezePanel";
import PendingUpgradePanel from "../components/admin/PendingUpgradePanel";
import BatchPausePanel from "../components/admin/BatchPausePanel";
import BatchWhitelistPanel from "../components/admin/BatchWhitelistPanel";
import AdminTransferPanel from "../components/admin/AdminTransferPanel";

import FeeAdminPanel from "../components/admin/FeeAdminPanel";
import OperatorAdminPanel from "../components/admin/OperatorAdminPanel";
import { useAdmin } from "../hooks/useAdmin";
import Spinner from "../components/Spinner";

interface Props {
  publicKey: string;
  onSign: (xdr: string) => Promise<string>;
  gatePassed?: boolean;
}

export default function AdminDashboard({ publicKey, onSign, gatePassed = true }: Props) {
  const { isAdmin, isPendingAdmin, adminAddress, pendingAdminAddress, loading, refresh } =
    useAdmin(publicKey);

  const effectiveAdmin = isAdmin && gatePassed;

  return (
    <div className="dashboard admin-dashboard">
      <header className="flex-between mb-6">
        <div>
          <h2 className="text-xl font-bold">Admin Dashboard</h2>
          <p className="text-sm text-muted">
            Operational tools for contract administration and data-integrity recovery.
          </p>
        </div>
      </header>

      {loading ? (
        <div className="flex gap-2 items-center text-muted" role="status">
          <Spinner size="sm" />
          <span>Loading admin context…</span>
        </div>
      ) : (
        <p className="text-sm text-muted mb-6">
          {isAdmin
            ? `Authorized as contract admin (${adminAddress?.slice(0, 8)}…).`
            : isPendingAdmin
            ? `Pending admin — accept the transfer to take ownership (${pendingAdminAddress?.slice(0, 8)}…).`
            : "Diagnostic tools are available in read-only mode. Repair actions require the contract admin wallet."}
        </p>
      )}

      <div className="card admin-dashboard__section mb-4">
        <AdminRepairPanel adminKey={publicKey} onSign={onSign} gatePassed={gatePassed} />
        <ProtocolStatsPanel callerKey={publicKey} />
      </div>

      <div className="card admin-dashboard__section mb-4">
        <MerchantFreezePanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
        <PendingUpgradePanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
      </div>

      <div
        className="card admin-dashboard__section mb-4"
        style={{ opacity: effectiveAdmin ? 1 : 0.6 }}
        aria-disabled={!effectiveAdmin}
      >
        {!effectiveAdmin && !loading && (
          <div className="network-warning mb-4" role="alert">
            <span>🔒</span>
            <span>Admin access required to change the protocol fee.</span>
          </div>
        )}
        <FeeAdminPanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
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
          </div>
        )}
        <BatchPausePanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
      </div>

      <div
        className="card admin-dashboard__section mb-4"
        style={{ opacity: effectiveAdmin ? 1 : 0.6 }}
        aria-disabled={!effectiveAdmin}
      >
        {!effectiveAdmin && !loading && (
          <div className="network-warning mb-4" role="alert">
            <span>🔒</span>
            <span>Admin access required to manage the whitelist.</span>
          </div>
        )}
        <BatchWhitelistPanel adminKey={publicKey} onSign={onSign} isAdmin={effectiveAdmin} />
      </div>

      <div className="card admin-dashboard__section">
        <AdminTransferPanel
          publicKey={publicKey}
          onSign={onSign}
          isAdmin={effectiveAdmin}
          isPendingAdmin={isPendingAdmin}
          adminAddress={adminAddress}
          pendingAdminAddress={pendingAdminAddress}
          onSuccess={refresh}
        />
      </div>
    </div>
  );
}
