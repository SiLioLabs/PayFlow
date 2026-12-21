import { useCallback, useEffect, useRef, useState } from "react";
import { simulateTransactionPreview, type TxSimulationPreview } from "../stellar";

export interface UseTransactionPreviewResult {
  preview: TxSimulationPreview | null;
  loading: boolean;
  error: string | null;
  override: boolean;
  setOverride: (value: boolean) => void;
  /** Signing must be blocked until the user explicitly overrides a safe failure. */
  blocked: boolean;
  refresh: () => void;
}

export type TransactionPreviewState = UseTransactionPreviewResult;

/**
 * Simulates a transaction before it is signed, typically when a confirmation
 * UI opens, and exposes the simulation result plus an override flag so the
 * user can proceed past a safe failure.
 *
 * `buildXdr` should be memoized (e.g. with `useCallback`) so the simulation
 * only re-runs when the operation's inputs actually change.
 *
 * @param buildXdr - Nullable memoized builder that resolves to the transaction
 *   XDR to simulate. When `null`, no simulation is performed and the hook
 *   returns an idle state.
 * @param enabled - Whether simulation should run. Defaults to `true`; when
 *   `false` the hook resets to an idle state without calling `buildXdr`.
 * @returns An object containing `preview` (the latest `TxSimulationPreview` or
 *   `null`), `loading` (whether a simulation is in flight), `error` (the RPC or
 *   thrown error message, or `null`), `override` and `setOverride` (user
 *   override state for safe failures), `blocked` (`true` while signing must be
 *   blocked because the preview blocks signing and no override is set), and
 *   `refresh` (a stable callback that re-runs the simulation).
 *
 * @remarks
 * Side effects: performs a network call via `simulateTransactionPreview`,
 * updates React state (`preview`, `loading`, `error`, `override`), and
 * cancels in-flight simulations when the component unmounts or when
 * `buildXdr`, `enabled`, or the refresh nonce changes.
 *
 * @example
 * ```tsx
 * const buildXdr = useCallback(() => buildPaymentXdr(amount, destination), [amount, destination]);
 * const { preview, loading, error, blocked, override, setOverride, refresh } =
 *   useTransactionPreview(buildXdr, isConfirmOpen);
 *
 * if (blocked) {
 *   return <button onClick={() => setOverride(true)}>Override warning</button>;
 * }
 * ```
 */
export function useTransactionPreview(
  buildXdr: (() => Promise<string>) | null,
  enabled = true
): UseTransactionPreviewResult {
  const [preview, setPreview] = useState<TxSimulationPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [override, setOverride] = useState(false);
  const [nonce, setNonce] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setPreview(null);
    setError(null);
    setOverride(false);
    setLoading(false);

    if (!enabled || !buildXdr) return;

    let cancelled = false;
    setLoading(true);

    buildXdr()
      .then((xdr) => simulateTransactionPreview(xdr))
      .then((result) => {
        if (cancelled || !mountedRef.current) return;
        if (result) {
          setPreview(result);
          setError(result.rpcError);
        }
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled || !mountedRef.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [buildXdr, enabled, nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  return {
    preview,
    loading,
    error,
    override,
    setOverride,
    blocked: !!preview?.blockSigning && !override,
    refresh,
  };
}
