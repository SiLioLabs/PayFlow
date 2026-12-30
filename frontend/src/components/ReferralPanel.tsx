/**
 * ReferralPanel — shows the connected user's referral link and referred count.
 *
 * - Displays the user's own address as a shareable referral code
 * - Generates a share link: <BASE_URL>/?ref=<ADDRESS>&merchant=<ADDRESS>
 *   (base URL is VITE_APP_BASE_URL env var, falls back to https://app.payflow.io)
 * - Copy button for both the raw address and the full share link
 * - Counts users referred by querying 'referred' contract events
 * - Shows a self-referral warning if the URL ?ref= param matches the user's address
 *
 * Issue #661
 */
import React, { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_TOKEN,
  buildWithdrawReferralRewardsTx,
  fetchEvents,
  getReferralRewardBalance,
} from "../stellar";
import { formatXlm } from "../utils/format";
import { friendlyError } from "../utils/errors";
import { useClipboard } from "../hooks/useClipboard";
import { buildReferralUrl, getReferrerFromSearch } from "../utils/subscribeLink";

export { buildReferralUrl, getReferrerFromSearch } from "../utils/subscribeLink";

// ── Copy icon / Check icon (inline to avoid extra files) ─────────────────────

function CopyIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      className="fade-in"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

// ── Inline copy button (uses its own useClipboard instance) ───────────────────

interface InlineCopyButtonProps {
  text: string;
  ariaLabel: string;
}

function InlineCopyButton({ text, ariaLabel }: InlineCopyButtonProps) {
  const { copied, copy } = useClipboard();
  return (
    <button
      className="btn-secondary copy-btn referral-copy-btn"
      onClick={() => copy(text)}
      aria-label={ariaLabel}
      title={copied ? "Copied!" : "Copy to clipboard"}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      <span className="referral-copy-btn__label">{copied ? "Copied!" : "Copy"}</span>
    </button>
  );
}

// ── ReferralPanel ─────────────────────────────────────────────────────────────

interface Props {
  /** Connected wallet public key — null when wallet not yet connected */
  publicKey: string | null;
  /** Merchant address to pre-fill in the generated subscribe link. */
  merchant?: string | null;
  /**
   * Signs and submits a transaction. When provided, the panel also shows the
   * accrued referral reward balance and lets the referrer withdraw it.
   */
  onSign?: (xdr: string) => Promise<string>;
  /** Token contract whose rewards are shown; defaults to the app's default token. */
  token?: string;
}

export default function ReferralPanel({ publicKey, merchant, onSign, token = DEFAULT_TOKEN }: Props) {
  const [referredCount, setReferredCount] = useState<number | null>(null);
  const [loadingCount, setLoadingCount] = useState(false);
  const [rewardBalance, setRewardBalance] = useState<bigint | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawStatus, setWithdrawStatus] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  // Detect self-referral: check if current URL contains ?ref=<publicKey>
  const selfReferralWarning = useMemo(() => {
    if (!publicKey) return false;
    const refParam = getReferrerFromSearch(window.location.search);
    return refParam === publicKey;
  }, [publicKey]);

  const referralUrl = useMemo(
    () =>
      publicKey
        ? buildReferralUrl(publicKey, undefined, merchant)
        : buildReferralUrl("YOUR_ADDRESS"),
    [publicKey, merchant]
  );

  // Fetch referred count from contract events
  useEffect(() => {
    if (!publicKey) return;

    setLoadingCount(true);
    fetchEvents("referred", publicKey)
      .then(({ events }) => {
        // Each 'referred' event where topic[1] === publicKey means this user
        // referred someone. Count unique referred addresses.
        const uniqueReferees = new Set(events.map((e) => e.address).filter(Boolean));
        setReferredCount(uniqueReferees.size);
      })
      .catch(() => setReferredCount(null))
      .finally(() => setLoadingCount(false));
  }, [publicKey]);

  const canWithdraw = Boolean(onSign && publicKey);

  // Referral rewards accrue per token; only fetched when withdrawal is possible.
  useEffect(() => {
    if (!canWithdraw || !publicKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const balance = await getReferralRewardBalance(token, publicKey);
        if (!cancelled) setRewardBalance(balance ?? null);
      } catch {
        if (!cancelled) setRewardBalance(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canWithdraw, publicKey, token]);

  async function handleWithdraw() {
    if (!onSign || !publicKey || withdrawing) return;
    setWithdrawing(true);
    setWithdrawStatus(null);
    try {
      const xdr = await buildWithdrawReferralRewardsTx(publicKey, token);
      await onSign(xdr);
      setWithdrawStatus({ ok: true, message: "Rewards withdrawn." });
      setRewardBalance(0n);
    } catch (e) {
      setWithdrawStatus({
        ok: false,
        message: friendlyError(e instanceof Error ? e.message : String(e)),
      });
    } finally {
      setWithdrawing(false);
    }
  }

  return (
    <section className="referral-panel card" aria-label="Referral program">
      <div className="referral-panel__header">
        <h3 className="referral-panel__title">Referral Program</h3>
        <p className="referral-panel__subtitle text-muted text-sm">
          Share your referral link to invite others to PayFlow.
        </p>
      </div>

      {/* Self-referral warning */}
      {selfReferralWarning && (
        <div
          className="referral-panel__self-warning"
          role="alert"
          data-testid="self-referral-warning"
        >
          ⚠ You cannot refer yourself — the contract rejects self-referral (error 11).
        </div>
      )}

      {/* Referral code (user's own address) */}
      <div className="referral-panel__section">
        <span className="referral-panel__label text-sm text-muted">Your referral code</span>
        <div className="referral-panel__code-row">
          <code
            className="referral-panel__code"
            data-testid="referral-code"
            aria-label="Your referral code"
          >
            {publicKey ?? "Connect wallet to see your referral code"}
          </code>
          {publicKey && (
            <InlineCopyButton text={publicKey} ariaLabel="Copy referral code (wallet address)" />
          )}
        </div>
      </div>

      {/* Share link */}
      <div className="referral-panel__section">
        <span className="referral-panel__label text-sm text-muted">Share link</span>
        <div className="referral-panel__link-row">
          <a
            href={publicKey ? referralUrl : undefined}
            className="referral-panel__link text-sm"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open referral link in new tab"
            data-testid="referral-link"
          >
            {referralUrl}
          </a>
          {publicKey && (
            <InlineCopyButton text={referralUrl} ariaLabel="Copy referral share link" />
          )}
        </div>
      </div>

      {/* Referred count */}
      <div className="referral-panel__stats" aria-live="polite" aria-atomic="true">
        <span className="referral-panel__stat-label text-sm text-muted">Users referred</span>
        <span
          className="referral-panel__stat-value"
          data-testid="referred-count"
          role="status"
          aria-label={
            loadingCount
              ? "Loading referred count"
              : referredCount === null
                ? "Referred count unavailable"
                : `${referredCount} users referred`
          }
        >
          {loadingCount ? (
            <span className="skeleton referral-skeleton" aria-hidden="true" />
          ) : referredCount === null ? (
            <span className="text-muted">—</span>
          ) : (
            <strong>{referredCount}</strong>
          )}
        </span>
      </div>

      {canWithdraw && (
        <div className="referral-panel__stats" data-testid="referral-rewards">
          <span className="referral-panel__stat-label text-sm text-muted">Reward balance</span>
          <span className="referral-panel__stat-value" data-testid="referral-reward-balance">
            {rewardBalance === null ? "—" : formatXlm(rewardBalance)}
          </span>
          <button
            type="button"
            className="btn-primary"
            onClick={handleWithdraw}
            disabled={withdrawing || rewardBalance === null || rewardBalance <= 0n}
          >
            {withdrawing ? "Withdrawing…" : "Withdraw rewards"}
          </button>
          {withdrawStatus && (
            <p
              role={withdrawStatus.ok ? "status" : "alert"}
              className="text-sm"
              style={{ color: withdrawStatus.ok ? "var(--color-success)" : "var(--color-danger)" }}
              data-testid="referral-withdraw-status"
            >
              {withdrawStatus.message}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
