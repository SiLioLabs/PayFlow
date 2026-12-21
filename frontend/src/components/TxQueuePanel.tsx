/**
 * TxQueuePanel — collapsible fixed-position panel showing the last 10 transactions.
 *
 * Subscribes to the txQueue singleton service and re-renders on every state
 * change.  Auto-opens when a new transaction is enqueued.
 *
 * Issue #658
 */
import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  addListener,
  setPanelOpen,
  removeEntry,
  clearAllEntries,
  type TxEntry,
} from "../services/txQueue";
import { explorerTxUrl } from "../stellar";
import CopyButton from "./CopyButton";
import { formatTimeWithSeconds } from "../utils/format";
import { useI18n } from "../i18n";

// ── Status helpers ─────────────────────────────────────────────────────────────

const STATUS_LABEL_KEY: Record<TxEntry["status"], string> = {
  pending: "tx.queue.status.pending",
  submitted: "tx.queue.status.submitted",
  confirmed: "tx.queue.status.confirmed",
  failed: "tx.queue.status.failed",
};

const STATUS_CLASS: Record<TxEntry["status"], string> = {
  pending: "tx-status--pending",
  submitted: "tx-status--submitted",
  confirmed: "tx-status--confirmed",
  failed: "tx-status--failed",
};

function formatTimestamp(iso: string): string {
  try {
    return formatTimeWithSeconds(new Date(iso));
  } catch {
    return iso;
  }
}

function truncateHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

// ── Sub-components ────────────────────────────────────────────────────────────

interface TxEntryRowProps {
  entry: TxEntry;
}

function TxEntryRow({ entry }: TxEntryRowProps) {
  const { t } = useI18n();
  const [retrying, setRetrying] = useState(false);
  const retryCallback = entry.retry;

  const handleRetry = useCallback(async () => {
    if (!retryCallback) return;
    setRetrying(true);
    try {
      // Re-simulation is performed inside the stored retry callback where available.
      // The UI warns about double-submit before invoking it.
      await retryCallback();
    } finally {
      setRetrying(false);
    }
  }, [retryCallback]);

  const handleDiscard = useCallback(() => {
    removeEntry(entry.id);
  }, [entry.id]);

  const isInterrupted = entry.status === "pending" && !entry.hash;
  const showRecovery = isInterrupted || entry.status === "failed";

  const statusLabel = t(STATUS_LABEL_KEY[entry.status]);

  return (
    <li className="tx-queue-entry" aria-label={t("tx.queue.entry.ariaLabel", { operation: entry.operation })}>
      <div className="tx-queue-entry__header">
        <span className="tx-queue-entry__operation">{entry.operation}</span>
        <span
          className={`tx-queue-entry__status ${STATUS_CLASS[entry.status]}`}
          aria-label={t("tx.queue.entry.statusAriaLabel", { status: statusLabel })}
        >
          {statusLabel}
        </span>
      </div>

      <div className="tx-queue-entry__meta">
        <time className="tx-queue-entry__time text-muted text-sm" dateTime={entry.timestamp}>
          {formatTimestamp(entry.timestamp)}
        </time>

        {entry.hash && (
          <span className="tx-queue-entry__hash-row">
            <a
              href={explorerTxUrl(entry.hash)}
              target="_blank"
              rel="noopener noreferrer"
              className="tx-queue-entry__explorer-link text-sm"
              aria-label={t("tx.queue.entry.viewOnExplorer", { hash: entry.hash })}
            >
              {truncateHash(entry.hash)}
            </a>
            <CopyButton
              text={entry.hash}
              ariaLabel={t("tx.queue.entry.copyHash", { hash: entry.hash })}
            />
          </span>
        )}
      </div>

      {entry.preview?.feeXlm && (
        <p
          className="tx-queue-entry__preview-fee text-xs text-muted"
          data-testid={`tx-preview-fee-${entry.id}`}
        >
          {t("tx.queue.entry.estimatedFee", { fee: entry.preview.feeXlm })}
        </p>
      )}

      {entry.preview?.errorMessage && (
        <p
          className="tx-queue-entry__preview-error text-xs text-error"
          role="status"
          data-testid={`tx-preview-error-${entry.id}`}
        >
          {t("tx.queue.entry.simulation", { message: entry.preview.errorMessage })}
          {entry.preview.errorCode && ` (${entry.preview.errorCode})`}
        </p>
      )}

      {isInterrupted && (
        <div
          className="tx-queue-entry__error"
          role="alert"
          style={{ background: "var(--color-warning-bg)", borderColor: "var(--color-warning)" }}
        >
          <span className="text-sm" style={{ color: "var(--color-warning-text)" }}>
            {t("tx.queue.entry.interrupted")}
          </span>
        </div>
      )}

      {entry.status === "failed" && (
        <div className="tx-queue-entry__error" role="alert">
          <span className="text-sm text-error">{entry.error ?? t("tx.queue.entry.unknownError")}</span>
        </div>
      )}

      {showRecovery && (
        <div
          className="tx-queue-entry__actions"
          style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}
        >
          {entry.retry ? (
            <button
              className="btn-secondary tx-queue-entry__retry"
              onClick={handleRetry}
              disabled={retrying}
              aria-label={t(
                isInterrupted ? "tx.queue.entry.resumeAriaLabel" : "tx.queue.entry.retryAriaLabel",
                { operation: entry.operation }
              )}
              title={t("tx.queue.entry.retryTitle")}
            >
              {retrying
                ? t("tx.queue.entry.retrying")
                : isInterrupted
                  ? t("tx.queue.entry.resume")
                  : t("tx.queue.entry.retry")}
            </button>
          ) : isInterrupted ? (
            <span className="text-sm text-muted">{t("tx.queue.entry.noRetryAvailable")}</span>
          ) : null}
          <button
            className="btn-secondary tx-queue-entry__discard"
            onClick={handleDiscard}
            aria-label={t("tx.queue.entry.discardAriaLabel", { operation: entry.operation })}
          >
            {t("tx.queue.entry.discard")}
          </button>
        </div>
      )}

      {(isInterrupted || entry.status === "pending") && (
        <p className="text-xs text-muted" style={{ marginTop: 4 }}>
          {t("tx.queue.entry.doubleSubmitWarning")}
        </p>
      )}
    </li>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export default function TxQueuePanel() {
  const { t } = useI18n();
  const [entries, setEntries] = useState<TxEntry[]>([]);
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const prevStatusesRef = useRef<Map<string, TxEntry["status"]>>(new Map());

  useEffect(() => {
    // Subscribe to queue; returns unsubscribe fn
    const unsub = addListener((newEntries, newOpen) => {
      setEntries(newEntries);
      setOpen(newOpen);
    });
    return unsub;
  }, []);

  // Announce status transitions exactly once per change
  useEffect(() => {
    const prevStatuses = prevStatusesRef.current;
    const nextStatuses = new Map<string, TxEntry["status"]>();
    const messages: string[] = [];

    for (const entry of entries) {
      nextStatuses.set(entry.id, entry.status);
      const prevStatus = prevStatuses.get(entry.id);
      if (prevStatus !== entry.status) {
        messages.push(
          `${entry.operation} transaction ${STATUS_LABEL[entry.status].toLowerCase()}`
        );
      }
    }

    prevStatusesRef.current = nextStatuses;

    if (messages.length > 0) {
      setAnnouncement(messages.join(". "));
    }
  }, [entries]);

  const handleToggle = useCallback(() => {
    setPanelOpen(!open);
  }, [open]);

  const handleClose = useCallback(() => {
    setPanelOpen(false);
  }, []);

  const handleClearAll = useCallback(() => {
    clearAllEntries();
  }, []);

  // Don't render if there are no transactions yet
  if (entries.length === 0) return null;

  const pendingCount = entries.filter(
    (e) => e.status === "pending" || e.status === "submitted"
  ).length;

  return (
    <section
      className={`tx-queue-panel${open ? " tx-queue-panel--open" : ""}`}
      aria-label="Transaction queue"
      aria-label={t("tx.queue.panel.ariaLabel")}
      aria-expanded={open}
    >
      <div
        className="tx-queue-panel__live-region"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {announcement}
      </div>
      {/* Header / toggle bar */}
      <button
        className="tx-queue-panel__toggle"
        onClick={handleToggle}
        aria-controls="tx-queue-list"
        aria-expanded={open}
        aria-label={
          open ? t("tx.queue.panel.collapseAriaLabel") : t("tx.queue.panel.expandAriaLabel")
        }
      >
        <span className="tx-queue-panel__title">
          {t("tx.queue.panel.title")}
          {pendingCount > 0 && (
            <span
              className="tx-queue-panel__badge"
              aria-label={t("tx.queue.panel.inProgressAriaLabel", { count: pendingCount })}
            >
              {pendingCount}
            </span>
          )}
        </span>
        <span className="tx-queue-panel__chevron" aria-hidden="true">
          {open ? "▾" : "▴"}
        </span>
      </button>

      {/* Entry list */}
      {open && (
        <div className="tx-queue-panel__body">
          <div className="tx-queue-panel__actions" style={{ display: "flex", gap: 8 }}>
            <button
              className="btn-secondary tx-queue-panel__clear-all"
              onClick={handleClearAll}
              aria-label={t("tx.queue.panel.clearAllAriaLabel")}
            >
              {t("tx.queue.panel.clearAll")}
            </button>
            <button
              className="btn-secondary tx-queue-panel__close"
              onClick={handleClose}
              aria-label={t("tx.queue.panel.closeAriaLabel")}
            >
              {t("tx.queue.panel.close")}
            </button>
          </div>
          <p className="text-xs text-muted" style={{ padding: "8px 16px 0", margin: 0 }}>
            {t("tx.queue.panel.hint")}
          </p>
          <ul
            id="tx-queue-list"
            className="tx-queue-list"
            aria-label={t("tx.queue.panel.listAriaLabel")}
          >
            {entries.map((entry) => (
              <TxEntryRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
