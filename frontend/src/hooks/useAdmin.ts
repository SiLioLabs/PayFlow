import { useState, useEffect, useCallback } from "react";
import {
  getContractAdmin,
  getContractPendingAdmin,
  getOperator,
  getKeeperTipBps,
} from "../stellar";

export interface UseAdminResult {
  adminAddress: string | null;
  pendingAdminAddress: string | null;
  operatorAddress: string | null;
  keeperTipBps: number | null;
  isAdmin: boolean;
  isPendingAdmin: boolean;
  loading: boolean;
  operatorLoading: boolean;
  error: string | null;
  operatorError: string | null;
  refresh: () => Promise<void>;
}

/**
 * Resolves contract admin status by comparing the connected wallet
 * against the on-chain admin address returned by `get_admin` and
 * the pending admin from `get_pending_admin`.
 */
export function useAdmin(publicKey: string | null): UseAdminResult {
  const [adminAddress, setAdminAddress] = useState<string | null>(null);
  const [pendingAdminAddress, setPendingAdminAddress] = useState<string | null>(null);
  const [operatorAddress, setOperatorAddress] = useState<string | null>(null);
  const [keeperTipBps, setKeeperTipBps] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [operatorLoading, setOperatorLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [operatorError, setOperatorError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!publicKey) {
      setAdminAddress(null);
      setPendingAdminAddress(null);
      setOperatorAddress(null);
      setKeeperTipBps(null);
      setError(null);
      setOperatorError(null);
      return;
    }

    setLoading(true);
    setError(null);
    setOperatorLoading(true);
    setOperatorError(null);

    try {
      const [admin, pending] = await Promise.all([
        getContractAdmin(publicKey),
        getContractPendingAdmin(publicKey),
      ]);
      setAdminAddress(admin);
      setPendingAdminAddress(pending ?? null);
      if (!admin) {
        setError("Contract admin is not configured.");
      }
    } catch (e: unknown) {
      setAdminAddress(null);
      setPendingAdminAddress(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }

    try {
      const [operator, tipBps] = await Promise.all([
        getOperator(publicKey),
        getKeeperTipBps(publicKey),
      ]);
      setOperatorAddress(operator ?? null);
      setKeeperTipBps(tipBps ?? null);
    } catch (e: unknown) {
      setOperatorAddress(null);
      setKeeperTipBps(null);
      setOperatorError(e instanceof Error ? e.message : String(e));
    } finally {
      setOperatorLoading(false);
    }
  }, [publicKey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const isAdmin = !!publicKey && !!adminAddress && publicKey === adminAddress;
  const isPendingAdmin =
    !!publicKey && !!pendingAdminAddress && publicKey === pendingAdminAddress;

  return {
    adminAddress,
    pendingAdminAddress,
    operatorAddress,
    keeperTipBps,
    isAdmin,
    isPendingAdmin,
    loading,
    operatorLoading,
    error,
    operatorError,
    refresh,
  };
}
