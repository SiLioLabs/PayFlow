import React, { useCallback, useEffect, useRef, useState } from "react";
import { buildWhitelistBatchAddTx, buildWhitelistBatchRemoveTx } from "../../stellar";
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
 * Contract hard limit per `whitelist_batch_add` / `whitelist_batch_remove` call.
 * Sourced from CONTRACT_LIMITS so the UI cannot drift from
 * `caps::MAX_WHITELIST_BATCH_SIZE` in contract/src/caps.rs.
 */
const MAX_WHITELIST_BATCH = CONTRACT_LIMITS.MAX_BATCH_WHITELIST;

type WhitelistAction = "add" | "remove";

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
   * Optional async initialiser (e.g. fetching current whitelist size).
   * The panel shows a skeleton until this settles. Defaults to an immediately-
   * resolved promise. Receives an `AbortSignal` — stale completions are
   * discarded when the signal has been aborted or superseded by a newer call.
   */
  onInit?: (signal: AbortSignal) => Promise<void>;
}

/**
 * BatchWhitelistPanel — lets an admin add or remove multiple merchant addresses
 * from the whitelist in a single operation.
 *
 * Loading state: `AdminAddressListSkeleton` with aria-busy.
 * Empty state: textarea shown with a hint — visually and semantically distinct.
 * Error state: red card with actionable Retry button.
 *
 * Stale responses: each `onInit` invocation is paired with an `AbortController`
 * and a monotonic sequence counter. Results from superseded calls are dropped.
 */
export default function BatchWhitelistPanel({ adminKey, onSign, isAdmin, onInit }: Props) {
  const { t } = useI18n();
  const { toasts, addToast, removeToast, pauseToast, resumeToast } = useToast();
  const tx = useTransaction();

  const [rawInput, setRawInput] = useState("");
  const [action, setAction] = useState<WhitelistAction>("add");
  const [showConfirm, setShowConfirm] = useState(false);
  // With no onInit seam there is nothing async to await, so start ready rather
  // than flashing a skeleton that resolves on the next microtask.
  const [panelState, setPanelState] = useState<PanelState>(onInit ? "loading" : "ready");
  const [initError, setInitError] = useState<string | null>(null);

  const latestSeqRef = useRef(0);

  const runInit = () => {
    const seq = ++latestSeqRef.current;
    const controller = new AbortController();
    const { signal } = controller;

    setPanelState("loading");
    setInitError(null);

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

    return () => controller.abort();
  };

  useEffect(() => {
    // No async init seam supplied — nothing to load, stay in the ready state.
    if (!onInit) return;
    return runInit();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey, onInit]);

  const { valid, invalid } = parseAddressList(rawInput);
  const canSubmit =
    isAdmin &&
    valid.length > 0 &&
    invalid.length === 0 &&
    tx.status !== "pending" &&
    panelState === "ready";

  const chunks = chunkAddresses(valid, MAX_WHITELIST_BATCH);
  const txCount = chunks.length;

  const buildPreviewXdr = useCallback(async () => {
    const previewChunks = chunkAddresses(parseAddressList(rawInput).valid, MAX_WHITELIST_BATCH);
    if (!previewChunks.length) return "";
    const builder = action === "add" ? buildWhitelistBatchAddTx : buildWhitelistBatchRemoveTx;
    return builder(adminKey, previewChunks[0]);
  }, [action, adminKey, rawInput]);
  const previewState = useTransactionPreview(showConfirm ? buildPreviewXdr : null, showConfirm);

  async function executeWhitelist() {
    setShowConfirm(false);

    const builder = action === "add" ? buildWhitelistBatchAddTx : buildWhitelistBatchRemoveTx;
    const verb = action === "add" ? t("admin.batchWhitelist.added") : t("admin.batchWhitelist.removed");

    try {
      for (let i = 0; i < chunks.length; i++) {
        await tx.submit(
          async () => {
            const xdr = await builder(adminKey, chunks[i]);
            return onSign(xdr);
          },
          `${verb} ${i + 1}/${chunks.length}`,
          {
            preview: i === 0 ? previewState.preview : null,
            allowSimulationOverride: previewState.override,
          }
        );
      }
      addToast(
        t("admin.batchWhitelist.successToast", {
          verb,
          count: valid.length,
          plural: valid.length !== 1 ? "s" : "",
        }),
        "success"
      );
      setRawInput("");
    } catch (e: unknown) {
      addToast(
        t("admin.batchWhitelist.failureToast", {
          error: friendlyError(e instanceof Error ? e.message : String(e)),
        }),
        "error"
      );
    }
  }

  const verbLabel = action === "add" ? t("admin.batchWhitelist.addTo") : t("admin.batchWhitelist.removeFrom");
  const confirmMessage =
    txCount > 1
      ? t("admin.batchWhitelist.confirmMulti", {
          action: action === "add" ? t("admin.batchWhitelist.add") : t("admin.batchWhitelist.remove"),
          count: valid.length,
          direction: action === "add" ? t("admin.batchWhitelist.to") : t("admin.batchWhitelist.from"),
          txCount,
        })
      : t("admin.batchWhitelist.confirmSingle", {
          action: action === "add" ? t("admin.batchWhitelist.add") : t("admin.batchWhitelist.remove"),
          count: valid.length,
          plural: valid.length !== 1 ? "s" : "",
          verbLabel,
        });

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <section
      className="batch-whitelist-panel"
      aria-labelledby="batch-whitelist-heading"
      style={{ opacity: isAdmin ? 1 : 0.5 }}
    >
      <ToastContainer
        toasts={toasts}
        onRemove={removeToast}
        onPause={pauseToast}
        onResume={resumeToast}
      />

      <header className="mb-3">
        <h4 id="batch-whitelist-heading" className="text-base font-semibold">
          {t("admin.batchWhitelist.heading")}
        </h4>
        <p className="text-sm text-muted">
          {t("admin.batchWhitelist.description", { max: MAX_WHITELIST_BATCH })}
        </p>
      </header>

      {!isAdmin && (
        <div className="network-warning mb-3" role="alert">
          <span>🔒</span>
          <span>{t("admin.batchWhitelist.adminRequired")}</span>
        </div>
      )}

      {/* ── Loading state ── */}
      {panelState === "loading" && <AdminAddressListSkeleton />}

      {/* ── Error state ── */}
      {panelState === "error" && (
        <div
          className="card mb-3"
          role="alert"
          data-testid="batch-whitelist-error"
          style={{ borderColor: "var(--color-danger)" }}
        >
          <p className="text-sm text-error mb-2">
            {t("admin.batchWhitelist.loadFailed", { error: initError ?? "" })}
          </p>
          <button
            type="button"
            className="btn-secondary"
            onClick={runInit}
          >
            {t("admin.batchWhitelist.retry")}
          </button>
        </div>
      )}

      {/* ── Ready state (includes empty sub-state) ── */}
      {panelState === "ready" && (
        <>
          {/* Action selector */}
          <div className="form-group mb-3" role="group" aria-labelledby="whitelist-action-label">
            <span id="whitelist-action-label" className="form-label">
              {t("admin.batchWhitelist.action")}
            </span>
            <div className="flex gap-3 mt-1">
              <label className="flex gap-2 items-center" style={{ cursor: "pointer" }}>
                <input
                  type="radio"
                  name="whitelist-action"
                  value="add"
                  checked={action === "add"}
                  onChange={() => setAction("add")}
                  disabled={!isAdmin || tx.status === "pending"}
                />
                <span>{t("admin.batchWhitelist.addMerchants")}</span>
              </label>
              <label className="flex gap-2 items-center" style={{ cursor: "pointer" }}>
                <input
                  type="radio"
                  name="whitelist-action"
                  value="remove"
                  checked={action === "remove"}
                  onChange={() => setAction("remove")}
                  disabled={!isAdmin || tx.status === "pending"}
                />
                <span>{t("admin.batchWhitelist.removeMerchants")}</span>
              </label>
            </div>
          </div>

          <AddressListInput
            label={t("admin.batchWhitelist.merchantAddresses")}
            value={rawInput}
            onChange={setRawInput}
            disabled={!isAdmin || tx.status === "pending"}
          />

          {/* Empty sub-state: no addresses entered yet */}
          {rawInput.trim().length === 0 && (
            <p
              className="text-sm text-muted mb-3"
              data-testid="batch-whitelist-empty"
              aria-live="polite"
            >
              {t("admin.batchWhitelist.emptyHint")}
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
              <strong>{t("admin.batchWhitelist.previewLabel")}</strong>{" "}
              {t("admin.batchWhitelist.previewSummary", {
                count: valid.length,
                plural: valid.length !== 1 ? "s" : "",
                direction:
                  action === "add"
                    ? t("admin.batchWhitelist.addedTo")
                    : t("admin.batchWhitelist.removedFrom"),
              })}
              {txCount > 1 && (
                <span>
                  {" "}
                  {t("admin.batchWhitelist.previewInTransactions", { txCount })}
                </span>
              )}
              .
            </div>
          )}

          <button
            type="button"
            className={action === "add" ? "btn-primary" : "btn-danger"}
            onClick={() => setShowConfirm(true)}
            disabled={!canSubmit}
            aria-disabled={!canSubmit}
            aria-busy={tx.status === "pending"}
            title={!isAdmin ? t("admin.batchWhitelist.adminAccessRequired") : undefined}
          >
            {tx.status === "pending" ? (
              <span className="flex gap-2 items-center">
                <Spinner size="sm" />
                {action === "add"
                  ? t("admin.batchWhitelist.adding")
                  : t("admin.batchWhitelist.removing")}
              </span>
            ) : action === "add" ? (
              t("admin.batchWhitelist.addToWhitelist")
            ) : (
              t("admin.batchWhitelist.removeFromWhitelist")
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
          onConfirm={executeWhitelist}
          onCancel={() => setShowConfirm(false)}
          previewState={previewState}
        />
      )}
    </section>
  );
}
