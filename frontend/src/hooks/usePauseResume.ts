import { useCallback } from "react";
import { useTransaction } from "./useTransaction";
import { buildPauseTx, buildPauseUntilTx, buildResumeTx } from "../stellar";

/**
 * Hook managing subscription pause/resume operations.
 *
 * Provides actions to pause a subscription, pause it until a specific expiry
 * timestamp, and resume it. Each action builds the corresponding Stellar
 * transaction, requests a signature, submits it, and then refreshes the
 * subscription details.
 *
 * @param userKey - The subscriber's public key.
 * @param onSign - Callback function to sign transactions (receives the XDR and resolves to the signed XDR).
 * @param onRefresh - Callback function to refresh subscription details after a successful submission.
 * @returns An object containing the `pause`, `pauseUntil`, and `resume` action
 *   callbacks, plus `pauseTx`, `pauseUntilTx`, and `resumeTx` status objects
 *   (`{ state, error, isError }`) describing each transaction's progress.
 *
 * @remarks
 * Side effects: builds and submits transactions via `useTransaction`,
 * invokes `onSign` to obtain signatures, and calls `onRefresh` after each
 * submission. `pauseUntil` requires an expiry strictly in the future.
 *
 * @example
 * ```tsx
 * const { pause, pauseUntil, resume, pauseTx } = usePauseResume(
 *   userKey,
 *   signXdr,
 *   refreshSubscription
 * );
 *
 * await pause();
 * if (pauseTx.isError) console.error(pauseTx.error);
 * ```
 */
export function usePauseResume(
  userKey: string,
  onSign: (xdr: string) => Promise<string>,
  onRefresh: () => void
) {
  const pTx = useTransaction();
  const puTx = useTransaction();
  const rTx = useTransaction();

  const pause = useCallback(async () => {
    await pTx.submit(async () => {
      const xdr = await buildPauseTx(userKey);
      return onSign(xdr);
    });
    onRefresh();
  }, [userKey, onSign, onRefresh, pTx]);

  /**
   * Pauses the subscription until `expiry` (Unix seconds). The contract
   * rejects any expiry that isn't strictly in the future (InvalidPauseExpiry),
   * so callers must validate that before invoking this.
   */
  const pauseUntil = useCallback(
    async (expiry: bigint) => {
      await puTx.submit(async () => {
        const xdr = await buildPauseUntilTx(userKey, expiry);
        return onSign(xdr);
      });
      onRefresh();
    },
    [userKey, onSign, onRefresh, puTx]
  );

  const resume = useCallback(async () => {
    await rTx.submit(async () => {
      const xdr = await buildResumeTx(userKey);
      return onSign(xdr);
    });
    onRefresh();
  }, [userKey, onSign, onRefresh, rTx]);

  return {
    pause,
    pauseUntil,
    resume,
    pauseTx: {
      state: pTx.status,
      error: pTx.error,
      isError: pTx.isError,
    },
    pauseUntilTx: {
      state: puTx.status,
      error: puTx.error,
      isError: puTx.isError,
    },
    resumeTx: {
      state: rTx.status,
      error: rTx.error,
      isError: rTx.isError,
    },
  };
}
