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
  buildWithdrawReferralRewardsTx,
  DEFAULT_TOKEN,
  fetchEvents,
  getReferralRewardBalance,
  getSubscriptionToken,
} from "../stellar";
import { useClipboard } from "../hooks/useClipboard";
import { useTransaction } from "../hooks/useTransaction";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import ConfirmModal from "./ConfirmModal";
import { friendlyError } from "../utils/errors";

interface RewardBalance {
  token: string;
  amount: bigint;
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
import { useI18n } from "../i18n";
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
  const { t } = useI18n();
  return (
    <button
      className="btn-secondary copy-btn referral-copy-btn"
      onClick={() => copy(text)}
      aria-label={ariaLabel}
      title={copied ? t("merchant.referral.copied") : t("merchant.referral.copyToClipboard")}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      <span className="referral-copy-btn__label">
        {copied ? t("merchant.referral.copied") : t("merchant.referral.copy")}
      </span>
    </button>
  );
}

// ── ReferralPanel ─────────────────────────────────────────────────────────────

interface Props {
  /** Connected wallet public key — null when wallet not yet connected */
  publicKey: string | null;
  /** Merchant address to pre-fill in the generated subscribe link. */
  merchant?: string | null;
}

export default function ReferralPanel({ publicKey, merchant }: Props) {
  const { t } = useI18n();
  const [referredCount, setReferredCount] = useState<number | null>(null);
  const [loadingCount, setLoadingCount] = useState(false);
  const [rewardBalances, setRewardBalances] = useState<RewardBalance[]>([]);
  const [loadingRewards, setLoadingRewards] = useState(false);
  const [rewardError, setRewardError] = useState<string | null>(null);
  const [selectedReward, setSelectedReward] = useState<RewardBalance | null>(null);
  const tx = useTransaction();
  const { displayCurrentAmount } = useAmountDisplay();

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

    let cancelled = false;
    setLoadingCount(true);
    setLoadingRewards(true);
    setRewardError(null);
    fetchEvents("referred", publicKey)
      .then(async ({ events }) => {
        // Each 'referred' event where topic[1] === publicKey means this user
        // referred someone. Count unique referred addresses.
        const referees = [...new Set(events.map((e) => e.address).filter(Boolean))];
        if (cancelled) return;
        setReferredCount(referees.length);

        // Include the configured default token and tokens used by active referrals.
        // Contract reward accounting is token-specific, so each balance is read separately.
        const subscriptionTokens = await Promise.all(
          referees.map((user) => getSubscriptionToken(user))
        );
        const tokens = [
          ...new Set([DEFAULT_TOKEN, ...subscriptionTokens.filter((t): t is string => !!t)]),
        ];
        const balances = await Promise.all(
          tokens.map(async (token) => ({
            token,
            amount: await getReferralRewardBalance(publicKey, token),
          }))
        );
        if (!cancelled) setRewardBalances(balances);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setReferredCount(null);
        setRewardBalances([]);
        setRewardError(friendlyError(error instanceof Error ? error.message : String(error)));
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingCount(false);
          setLoadingRewards(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [publicKey]);

  const handleWithdraw = async () => {
    const reward = selectedReward;
    if (!publicKey || !reward || reward.amount <= 0n) return;

    setSelectedReward(null);
    setRewardError(null);
    try {
      await tx.submit(
        async () => buildWithdrawReferralRewardsTx(publicKey, reward.token),
        "Withdraw referral rewards"
      );
    } catch (error: unknown) {
      setRewardError(friendlyError(error instanceof Error ? error.message : String(error)));
      return;
    }

    try {
      const amount = await getReferralRewardBalance(publicKey, reward.token);
      setRewardBalances((current) =>
        current.map((item) => (item.token === reward.token ? { ...item, amount } : item))
      );
    } catch (error: unknown) {
      setRewardError(friendlyError(error instanceof Error ? error.message : String(error)));
    }
  };

  return (
    <section className="referral-panel card" aria-label={t("merchant.referral.ariaLabel")}>
      <div className="referral-panel__header">
        <h3 className="referral-panel__title">{t("merchant.referral.title")}</h3>
        <p className="referral-panel__subtitle text-muted text-sm">
          {t("merchant.referral.subtitle")}
        </p>
      </div>

      {/* Self-referral warning */}
      {selfReferralWarning && (
        <div
          className="referral-panel__self-warning"
          role="alert"
          data-testid="self-referral-warning"
        >
          {t("merchant.referral.selfReferralWarning")}
        </div>
      )}

      {/* Referral code (user's own address) */}
      <div className="referral-panel__section">
        <span className="referral-panel__label text-sm text-muted">
          {t("merchant.referral.yourReferralCode")}
        </span>
        <div className="referral-panel__code-row">
          <code
            className="referral-panel__code"
            data-testid="referral-code"
            aria-label={t("merchant.referral.yourReferralCode")}
          >
            {publicKey ?? t("merchant.referral.connectWalletPrompt")}
          </code>
          {publicKey && (
            <InlineCopyButton
              text={publicKey}
              ariaLabel={t("merchant.referral.copyReferralCodeAria")}
            />
          )}
        </div>
      </div>

      {/* Share link */}
      <div className="referral-panel__section">
        <span className="referral-panel__label text-sm text-muted">
          {t("merchant.referral.shareLink")}
        </span>
        <div className="referral-panel__link-row">
          <a
            href={publicKey ? referralUrl : undefined}
            className="referral-panel__link text-sm"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("merchant.referral.openLinkAria")}
            data-testid="referral-link"
          >
            {referralUrl}
          </a>
          {publicKey && (
            <InlineCopyButton
              text={referralUrl}
              ariaLabel={t("merchant.referral.copyShareLinkAria")}
            />
          )}
        </div>
      </div>

      {/* Referred count */}
      <div className="referral-panel__stats" aria-live="polite" aria-atomic="true">
        <span className="referral-panel__stat-label text-sm text-muted">
          {t("merchant.referral.usersReferred")}
        </span>
        <span
          className="referral-panel__stat-value"
          data-testid="referred-count"
          role="status"
          aria-label={
            loadingCount
              ? t("merchant.referral.loadingReferredCount")
              : referredCount === null
                ? t("merchant.referral.referredCountUnavailable")
                : t("merchant.referral.usersReferredCount", { count: referredCount })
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

      {publicKey && (
        <div className="referral-panel__rewards" aria-labelledby="referral-rewards-heading">
          <h4 id="referral-rewards-heading">Referral rewards</h4>
          {loadingRewards ? (
            <p className="text-sm text-muted" role="status">
              Loading reward balances…
            </p>
          ) : rewardBalances.length > 0 ? (
            <ul className="referral-panel__reward-list">
              {rewardBalances.map((reward) => (
                <li className="referral-panel__reward-row" key={reward.token}>
                  <span>
                    <strong>{displayCurrentAmount(reward.amount)}</strong>{" "}
                    <span className="text-sm text-muted" title={reward.token}>
                      {shortAddress(reward.token)}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => setSelectedReward(reward)}
                    disabled={reward.amount <= 0n || tx.status === "pending"}
                    aria-label={`Withdraw referral rewards in ${shortAddress(reward.token)}`}
                  >
                    {tx.status === "pending" && selectedReward?.token === reward.token
                      ? "Withdrawing…"
                      : "Withdraw"}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No referral rewards available.</p>
          )}
        </div>
      )}

      {rewardError && (
        <p className="text-error" role="alert">
          Referral rewards: {rewardError}
        </p>
      )}
      {selectedReward && (
        <ConfirmModal
          message={`Withdraw ${displayCurrentAmount(selectedReward.amount)} of referral rewards in ${shortAddress(selectedReward.token)}?`}
          onConfirm={handleWithdraw}
          onCancel={() => setSelectedReward(null)}
          confirmTestId="referral-withdraw-confirm"
          cancelTestId="referral-withdraw-cancel"
        />
      )}
    </section>
  );
}
