import { useState, useEffect, useCallback } from "react";
import { getContractAdmin, getContractPendingAdmin } from "../stellar";
import { useI18n } from "../i18n";

export interface UseAdminResult {
  adminAddress: string | null;
  pendingAdminAddress: string | null;
  isAdmin: boolean;
  isPendingAdmin: boolean;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * Resolves contract admin status by comparing the connected wallet
 * against the on-chain admin address returned by `get_admin` and
 * the pending admin from `get_pending_admin`.
 *
 * @param publicKey - The connected wallet's Stellar public key, or `null` when no wallet is connected.
 * @returns An object containing:
 *   - `adminAddress`: the on-chain admin address, or `null` if unavailable.
 *   - `pendingAdminAddress`: the pending admin address, or `null` if none.
 *   - `isAdmin`: `true` when `publicKey` matches `adminAddress`.
 *   - `isPendingAdmin`: `true` when `publicKey` matches `pendingAdminAddress`.
 *   - `loading`: `true` while admin data is being fetched.
 *   - `error`: an error message if fetching failed, otherwise `null`.
 *   - `refresh`: a callback that re-fetches the admin data.
 *
 * @remarks
 * Side effects: calls `getContractAdmin` and `getContractPendingAdmin` on the
 * Stellar network, updates React state, and automatically runs on mount and
 * whenever `publicKey` changes.
 *
 * @example
 * ```tsx
 * function AdminPanel() {
 *   const { isAdmin, loading, error } = useAdmin(publicKey);
 *   if (loading) return <p>Loading…</p>;
 *   if (error) return <p>{error}</p>;
 *   return isAdmin ? <AdminControls /> : <p>Not authorized</p>;
 * }
 * ```
 */
export function useAdmin(publicKey: string | null): UseAdminResult {
  const { t } = useI18n();
  const [adminAddress, setAdminAddress] = useState<string | null>(null);
  const [pendingAdminAddress, setPendingAdminAddress] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!publicKey) {
      setAdminAddress(null);
      setPendingAdminAddress(null);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const [admin, pending] = await Promise.all([
        getContractAdmin(publicKey),
        getContractPendingAdmin(publicKey),
      ]);
      setAdminAddress(admin);
      setPendingAdminAddress(pending ?? null);
      if (!admin) {
        setError(t("admin.notConfigured"));
      }
    } catch (e: unknown) {
      setAdminAddress(null);
      setPendingAdminAddress(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [publicKey, t]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const isAdmin = !!publicKey && !!adminAddress && publicKey === adminAddress;
  const isPendingAdmin =
    !!publicKey && !!pendingAdminAddress && publicKey === pendingAdminAddress;

  return { adminAddress, pendingAdminAddress, isAdmin, isPendingAdmin, loading, error, refresh };
}
