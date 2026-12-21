import React, { useCallback, useEffect, useRef, useState } from "react";
import { buildBatchPauseSubscriptionsTx } from "../../stellar";
import { parseAddressList, chunkAddresses } from "../../utils/addressValidation";
import { friendlyError } from "../../utils/errors";
import { useTransaction } from "../../hooks/useTransaction";
import { useTransactionPreview } from "../../hooks/useTransactionPreview";
import { useToast } from "../../hooks/useToast";
import AddressListInput from "./AddressListInput";
import ConfirmModal from "../ConfirmModal";
import Spinner from "../Spinner";
import ToastContainer from "../Toast";
import { AdminAddressListSkeleton } from "../Skeleton";
import { CONTRACT_LIMITS } from "../../constants";
import { useI18n } from "../../i18n";

/**
 * Contract hard limit per `batch_pause_subscriptions` call.
 * Sourced from CONTRACT_LIMITS so the UI cannot drift from
 * `caps::MAX_BATCH_PAUSE_SUBSCRIPTIONS` in contract/src/caps.rs.
 */
const MAX_PAUSE_BATCH = CONTRACT_LIMITS.MAX_BATCH_PAUSE;

// ── Panel load state ──────────────────────────────────────────────────────────

type PanelState = "loading" | "ready" | "error";

interface Props {
  /** The admin's wallet public key */
  adminKey: string;
  /** Signs a transaction XDR and returns the submitted tx hash */
  onSign: (xdr: string) => Promise<string>;
  /** Whether the connected wallet has admin privileges */
  isAdmin: boolean;
  /**
   * Optional async initialiser. When provided the panel shows a skeleton until
   * it resolves or rejects. This is the seam that lets tests inject a
   * controllable promise for race-condition coverage.
   *
   * Defaults to an immediately-resolved promise (no remote data needed).
   */
  onInit?: (signal: AbortSignal) => Promise<void>;
}

/**
 * BatchPausePanel — lets an admin paste a list of subscriber addresses and
 * pause all their subscriptions in one or more transactions.
 *
 * Loading state: shows an `AdminAddressListSkeleton` with aria-busy.
 * Empty state: shows the address textarea with a hint — distinct from loading.
 * Error state: shows an actionable retry banner — distinct from loading/empty.
 *
 * Stale-response prevention: each call to `onInit` is paired with an
 * `AbortController`. If a newer call starts before the previous one settles,
 * the previous result is ignored (the component checks `signal.aborted` before
 * applying state). This prevents an out-of-order slow response from clobbering
 * a newer, faster one.
 */
export default function BatchPausePanel({ adminKey, onSign, isAdmin, onInit }: Props) {
  const { t } = useI18n();
  const { toasts, addToast, removeToast, pauseToast, resumeToast } = useToast();
  const tx = useTransaction();

  const [rawInput, setRawInput] = useState("");
  const [showConfirm, setShowConfirm] = useState(false);
  // When no onInit seam is supplied there is no async work to wait for, so the
  // panel starts ready rather than flashing a skeleton that resolves instantly.
  const [panelState, setPanelState] = useState<PanelState>(onInit ? "loading" : "ready");
  const [initError, setInitError] = useState<string | null>(null);

  // Tracks the sequence number of the latest init call so older completions
  // can be discarded even without AbortController cancellation support.
  const latestSeqRef = useRef(0);

  useEffect(() => {
    // No async init seam supplied — nothing to load, stay in the ready state.
    if (!onInit) return;

    const seq = ++latestSeqRef.current;
    const controller = new AbortController();
    const { signal } = controller;

    setPanelState("loading");
    setInitError(null);

    onInit(signal).then(
      () => {
        if (signal.aborted || seq !== latestSeqRef.current) return;
        setPanelState("ready");
      },
      (err: unknown) => {
        if (signal.aborted || seq !== latestSeqRef.current) return;
        setInitError(err instanceof Error ? err.message : String(err));
        setPanelState("error");
      }
    );

    return () => {
      controller.abort();
    };
  // Re-run whenever the panel's identity changes (adminKey or onInit reference).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey, onInit]);

  const { valid, invalid } = parseAddressList(rawInput);
  const canSubmit =
    isAdmin && valid.length > 0 && invalid.length === 0 && tx.status !== "pending" && panelState === "ready";

  const chunks = chunkAddresses(valid, MAX_PAUSE_BATCH);
  const txCount = chunks.length;

  // Simulate the first chunk when the confirmation modal opens so the user sees
  // the resource fee and any predicted contract failure before signing.
  const buildPreviewXdr = useCallback(async () => {
    const previewChunks = chunkAddresses(parseAddressList(rawInput).valid, MAX_PAUSE_BATCH);
    if (!previewChunks.length) return "";
    return buildBatchPauseSubscriptionsTx(adminKey, previewChunks[0]);
  }, [adminKey, rawInput]);
  const previewState = useTransactionPreview(showConfirm ? buildPreviewXdr : null, showConfirm);

  async function executePause() {
    setShowConfirm(false);

    try {
      for (let i = 0; i < chunks.length; i++) {
        await tx.submit(
          async () => {
            const xdr = await buildBatchPauseSubscriptionsTx(adminKey, chunks[i]);
            return onSign(xdr);
          },
          `Batch Pause ${i + 1}/${chunks.length}`,
          {
            preview: i === 0 ? previewState.preview : null,
            allowSimulationOverride: previewState.override,
          }
        );
      }

      addToast(
        t("admin.batchPause.success", {
          count: valid.length,
          plural: valid.length !== 1 ? "s" : "",
        }),
        "success"
      );
      setRawInput("");
    } catch (e: unknown) {
      addToast(
        t("admin.batchPause.failed", {
          error: friendlyError(e instanceof Error ? e.message : String(e)),
        }),
        "error"
      );
    }
  }

  const confirmMessage =
    txCount > 1
      ? t("admin.batchPause.confirmMulti", {
          count: valid.length,
          txCount,
          perTx: MAX_PAUSE_BATCH,
        })
      : t("admin.batchPause.confirmSingle", {
          count: valid.length,
          plural: valid.length !== 1 ? "s" : "",
        });

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <section
      className="batch-pause-panel"
      aria-labelledby="batch-pause-heading"
      style={{ opacity: isAdmin ? 1 : 0.5 }}
    >
      <ToastContainer
        toasts={toasts}
        onRemove={removeToast}
        onPause={pauseToast}
        onResume={resumeToast}
      />

      <header className="mb-3">
        <h4 id="batch-pause-heading" className="text-base font-semibold">
          {t("admin.batchPause.heading")}
        </h4>
        <p className="text-sm text-muted">
          {t("admin.batchPause.description", { max: MAX_PAUSE_BATCH })}
        </p>
      </header>

      {!isAdmin && (
        <div className="network-warning mb-3" role="alert">
          <span>🔒</span>
          <span>{t("admin.batchPause.adminRequired")}</span>
        </div>
      )}

      {/* ── Loading state ── */}
      {panelState === "loading" && <AdminAddressListSkeleton />}

      {/* ── Error state ── */}
      {panelState === "error" && (
        <div
          className="card mb-3"
          role="alert"
          data-testid="batch-pause-error"
          style={{ borderColor: "var(--color-danger)" }}
        >
          <p className="text-sm text-error mb-2">
            {t("admin.batchPause.loadFailed", { error: initError ?? "" })}
          </p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              // Re-trigger the effect by bumping a counter via onInit re-reference
              // is not needed — just re-set loading so the effect re-runs when
              // a parent re-renders. Simplest pattern: expose a retry callback.
              setPanelState("loading");
              setInitError(null);
              const seq = ++latestSeqRef.current;
              const controller = new AbortController();
              const { signal } = controller;
              const initialise = onInit ?? (() => Promise.resolve());
              initialise(signal).then(
                () => {
                  if (signal.aborted || seq !== latestSeqRef.current) return;
                  setPanelState("ready");
                },
                (err: unknown) => {
                  if (signal.aborted || seq !== latestSeqRef.current) return;
                  setInitError(err instanceof Error ? err.message : String(err));
                  setPanelState("error");
                }
              );
            }}
          >
            {t("admin.batchPause.retry")}
          </button>
        </div>
      )}

      {/* ── Ready state (includes empty sub-state) ── */}
      {panelState === "ready" && (
        <>
          <AddressListInput
            label={t("admin.batchPause.addressesLabel")}
            value={rawInput}
            onChange={setRawInput}
            disabled={!isAdmin || tx.status === "pending"}
          />

          {/* Empty sub-state: no addresses entered yet */}
          {rawInput.trim().length === 0 && (
            <p
              className="text-sm text-muted mb-3"
              data-testid="batch-pause-empty"
              aria-live="polite"
            >
              {t("admin.batchPause.emptyHint")}
            </p>
          )}

          {valid.length > 0 && invalid.length === 0 && (
            <div
              className="mb-3 p-3 rounded-md"
              style={{
                background: "var(--color-surface-secondary, #f3f4f6)",
                fontSize: "0.85rem",
              }}
              role="status"
              aria-live="polite"
            >
              <strong>{t("admin.batchPause.previewLabel")}</strong>{" "}
              {t("admin.batchPause.previewSummary", {
                count: valid.length,
                plural: valid.length !== 1 ? "es" : "",
              })}
              {txCount > 1 && (
                <span>
                  {" "}
                  {t("admin.batchPause.previewInTransactions", { txCount })}
                </span>
              )}
              .
            </div>
          )}

          <button
            type="button"
            className="btn-danger"
            onClick={() => setShowConfirm(true)}
            disabled={!canSubmit}
            aria-disabled={!canSubmit}
            aria-busy={tx.status === "pending"}
            title={!isAdmin ? t("admin.batchPause.adminRequiredShort") : undefined}
          >
            {tx.status === "pending" ? (
              <span className="flex gap-2 items-center">
                <Spinner size="sm" />
                {t("admin.batchPause.pausing")}
              </span>
            ) : (
              t("admin.batchPause.pauseButton")
            )}
          </button>

          {tx.error && (
            <p className="text-error text-sm mt-2" role="alert">
              {friendlyError(tx.error)}
            </p>
          )}
        </>
      )}

      {showConfirm && (
        <ConfirmModal
          message={confirmMessage}
          onConfirm={executePause}
          onCancel={() => setShowConfirm(false)}
          previewState={previewState}
        />
      )}
    </section>
  );
}
