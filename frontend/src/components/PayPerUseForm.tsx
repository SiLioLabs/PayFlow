import React, { useState, useEffect, useMemo, forwardRef } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import Spinner from "./Spinner";
import { CONTRACT_LIMITS } from "../constants";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import { type AmountUnit, stroopsToXlm, formatInteger, parseAmount } from "../utils/format";
import { dailyLimitProgress } from "../utils/format";
import { validateStroopAmount } from "../utils/validation";
import { friendlyError } from "../utils/errors";
import { useI18n } from "../i18n";

interface PayPerUseFormProps {
  onPay: (amount: bigint, recipient?: string, nonce?: bigint) => Promise<void>;
  loading: boolean;
  isPaused?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  warningReason?: string;
  /** Daily limit state for proactive validation before wallet prompt */
  dailyLimit?: bigint | null;
  dailySpent?: bigint | null;
  dayActive?: boolean;
  isLimitLoading?: boolean;
}

/**
 * validatePayPerUseInput — thin wrapper around the canonical validateStroopAmount
 * preserved for backward-compatibility with amounts.test.ts and other callers
 * that rely on this export name and signature.
 */
export function validatePayPerUseInput(
  raw: string,
  unit: AmountUnit,
  maxStroops: bigint
): { stroops: bigint | null; error: string | null } {
  return validateStroopAmount(raw, unit, maxStroops);
}

/**
 * Validates an optional `pay_per_use_to` recipient address. An empty value is
 * valid (the field is optional); a non-empty value must be a Stellar account
 * (Ed25519) or contract address — the same shapes the contract accepts via
 * `Address`. Federated names are intentionally rejected since they cannot be
 * encoded into an `Address` ScVal without a resolver round-trip.
 */
function validateRecipient(
  raw: string,
  t: (key: string, params?: Record<string, string | number>) => string
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (StrKey.isValidEd25519PublicKey(trimmed) || StrKey.isValidContract(trimmed)) {
    return null;
  }
  return t("validation.invalidRecipient");
}

const PayPerUseForm = forwardRef<HTMLInputElement, PayPerUseFormProps>(
  (
    {
      onPay,
      loading,
      isPaused = false,
      disabled = false,
      disabledReason,
      warningReason,
      dailyLimit = null,
      dailySpent = null,
      dayActive = false,
      isLimitLoading = false,
    },
    ref
  ) => {
    const { unit, displayCurrentAmount, decimals } = useAmountDisplay();
    const { t } = useI18n();
    const { unit, displayCurrentAmount } = useAmountDisplay();
    const [amount, setAmount] = useState("");
    const [recipient, setRecipient] = useState("");
    const [recipientError, setRecipientError] = useState<string | null>(null);
    const [submitError, setSubmitError] = useState<string | null>(null);
    // Nonce for the current intended payment. Generated once when the user
    // initiates a payment and reused across retries of the same queued tx so
    // the contract's idempotent `pay_per_use_with_nonce` can dedupe charges.
    const pendingNonceRef = React.useRef<bigint | null>(null);

    // Note (Issue #1263): Synchronous validation via useMemo is the single authoritative source of truth.
    // The previous debounced error state and effect were deliberately removed to eliminate lag and prevent duplicate error rendering.
    const validationResult = useMemo(() => {
      return validatePayPerUseInput(amount, unit, CONTRACT_LIMITS.MAX_PAY_PER_USE_AMOUNT);
    }, [amount, unit]);

    const amountError = amount.trim() ? validationResult.error : null;
    const convertedStroops = validationResult.stroops;

    // Keep input value in sync when the global unit preference changes
    useEffect(() => {
      if (convertedStroops !== null) {
        if (unit === "XLM") {
          setAmount(stroopsToXlm(convertedStroops, decimals));
        } else {
          setAmount(convertedStroops.toString());
        }
      }
    }, [unit]); // eslint-disable-line react-hooks/exhaustive-deps

    const formatAlternate = (stroops: bigint): string => {
      if (unit === "XLM") {
        return `${formatInteger(stroops)} STROOP`;
      } else {
        return `${stroopsToXlm(stroops, decimals)} XLM`;
      }
    };

    const isFormValid = convertedStroops !== null && !amountError && !recipientError;

    // Daily limit remaining logic — block submit when amount would exceed remaining budget
    const remaining = dailyLimit !== null && dailySpent !== null ? dailyLimit - dailySpent : null;
    const amountStroopsForLimit = useMemo(() => {
      if (convertedStroops !== null) return convertedStroops;
      if (!amount.trim()) return null;
      const parsed = parseAmount(amount, decimals);
      return parsed !== null && parsed > 0n ? parsed : null;
    }, [amount, convertedStroops, decimals]);
    const exceedsRemaining =
      remaining !== null && amountStroopsForLimit !== null && amountStroopsForLimit > remaining;
    const limitBlocked = remaining !== null && remaining <= 0n;
    const limitError = exceedsRemaining
      ? t("subscribe.limitExceedsRemaining", { remaining: displayCurrentAmount(remaining!) })
      : limitBlocked
        ? t("subscribe.limitReached")
        : null;

    const payDisabled = loading || isPaused || disabled || exceedsRemaining || limitBlocked;

    function handleRecipientChange(e: React.ChangeEvent<HTMLInputElement>) {
      const value = e.target.value;
      setRecipient(value);
      setRecipientError(validateRecipient(value, t));
    }

    function generateNonce(): bigint {
      // 63-bit random nonce derived from crypto randomness, falling back to
      // time-based randomness when unavailable.
      const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
      if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
        const buf = new Uint32Array(2);
        cryptoObj.getRandomValues(buf);
        const hi = BigInt(buf[0] & 0x7fffffff);
        const lo = BigInt(buf[1]);
        return (hi << 32n) | lo;
      }
      return BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
    }

    async function handleSubmit() {
      if (convertedStroops === null || payDisabled || exceedsRemaining) return;
      const trimmedRecipient = recipient.trim();
      if (trimmedRecipient) {
        const recipientErr = validateRecipient(trimmedRecipient, t);
        if (recipientErr) {
          setRecipientError(recipientErr);
          return;
        }
      }
      const stroops = convertedStroops;
      if (remaining !== null && stroops > remaining) {
        return;
      }
      setSubmitError(null);
      // Reuse the pending nonce for retries of the same intended payment;
      // only generate a fresh one once the previous payment succeeded.
      if (pendingNonceRef.current === null) {
        pendingNonceRef.current = generateNonce();
      }
      const nonce = pendingNonceRef.current;
      try {
        if (trimmedRecipient) {
          await onPay(stroops, trimmedRecipient, nonce);
        } else {
          await onPay(stroops, undefined, nonce);
        }
        pendingNonceRef.current = null;
        setAmount("");
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        const friendly = friendlyError(raw);
        setSubmitError(friendly);
      }
    }

    const payAriaLabel = disabled
      ? t("subscribe.payNowUnavailableUnhealthy")
      : isPaused
        ? t("subscribe.payNowUnavailableMaintenance")
        : undefined;

    const progress =
      dailyLimit !== null && dailySpent !== null ? dailyLimitProgress(dailySpent, dailyLimit) : 0;

    return (
      <div className="card">
        <h3 className="ppu-card__title">{t("subscribe.payPerUse")}</h3>
        {(dailyLimit !== null || isLimitLoading) && (
          <div
            style={{
              marginBottom: 12,
              padding: 10,
              background: "var(--color-surface-overlay)",
              borderRadius: 8,
              border: "1px solid var(--color-border)",
            }}
          >
            {isLimitLoading ? (
              <span className="text-xs text-muted">{t("subscribe.loadingDailyLimit")}</span>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <span className="text-xs text-muted">
                    {t("subscribe.limitLabel", { amount: displayCurrentAmount(dailyLimit!) })}
                  </span>
                  <span className="text-xs text-muted">
                    {t("subscribe.spentLabel", { amount: displayCurrentAmount(dailySpent!) })}
                  </span>
                  <span
                    className="text-xs"
                    style={{
                      fontWeight: 600,
                      color:
                        remaining !== null && remaining <= 0n
                          ? "var(--color-danger)"
                          : "var(--color-success)",
                    }}
                  >
                    {t("subscribe.remainingLabel", {
                      amount: remaining !== null ? displayCurrentAmount(remaining) : "—",
                    })}
                  </span>
                </div>
                <div
                  style={{
                    marginTop: 8,
                    height: 6,
                    background: "var(--color-border)",
                    borderRadius: 999,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${progress}%`,
                      height: "100%",
                      background: progress >= 100 ? "var(--color-danger)" : "var(--color-primary)",
                      transition: "width 0.2s",
                    }}
                  />
                </div>
                <p className="text-xs text-muted" style={{ marginTop: 6 }}>
                  {dayActive
                    ? t("subscribe.resetsAfterFirstSpend")
                    : t("subscribe.windowStartsOnFirstUse")}{" "}
                  {t("subscribe.percentUsed", { percent: progress })}
                </p>
              </>
            )}
          </div>
        )}
        <div className="ppu-card__row">
          <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
            <label htmlFor="ppu-amount-input" className="sr-only">
              {t("subscribe.amountLabel", { unit })}
            </label>
            <input
              id="ppu-amount-input"
              ref={ref}
              type="number"
              min={unit === "XLM" ? `0.${"0".repeat(Math.max(decimals - 1, 0))}1` : "1"}
              step={unit === "XLM" ? `0.${"0".repeat(Math.max(decimals - 1, 0))}1` : "1"}
              placeholder={`Amount in ${unit}`}
              aria-label={`Amount in ${unit}`}
              min={unit === "XLM" ? "0.0000001" : "1"}
              step={unit === "XLM" ? "0.0000001" : "1"}
              placeholder={t("subscribe.amountPlaceholder", { unit })}
              aria-label={t("subscribe.amountPlaceholder", { unit })}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={payDisabled}
              style={{ width: "100%" }}
              aria-invalid={amountError ? true : undefined}
              aria-describedby={amountError ? "ppu-amount-error" : undefined}
            />
            {amountError && (
              <span
                id="ppu-amount-error"
                data-testid="ppu-amount-error"
                className="text-error"
                role="alert"
              >
                {amountError}
              </span>
            )}
            {convertedStroops !== null && !amountError && (
              <span className="text-muted">= {formatAlternate(convertedStroops)}</span>
            )}
          </div>
          <button
            onClick={handleSubmit}
            disabled={!isFormValid || payDisabled}
            className="btn-primary ppu-card__pay-btn"
            aria-label={payAriaLabel}
          >
            {loading ? <Spinner size="sm" /> : t("subscribe.payNow")}
          </button>
        </div>
        <div className="ppu-card__recipient" style={{ marginTop: 8 }}>
          <label htmlFor="ppu-recipient-input" className="sr-only">
            {t("subscribe.recipientLabel")}
          </label>
          <input
            id="ppu-recipient-input"
            type="text"
            placeholder={t("subscribe.recipientLabel")}
            aria-label={t("subscribe.recipientLabel")}
            value={recipient}
            onChange={handleRecipientChange}
            onBlur={() => setRecipientError(validateRecipient(recipient, t))}
            disabled={payDisabled}
            style={{ width: "100%" }}
            aria-invalid={recipientError ? true : undefined}
            aria-describedby={recipientError ? "ppu-recipient-error" : undefined}
          />
          {recipientError && (
            <span
              id="ppu-recipient-error"
              className="text-error"
              data-testid="ppu-recipient-error"
              role="alert"
            >
              {recipientError}
            </span>
          )}
        </div>
        {disabled && disabledReason && (
          <p className="text-error" data-testid="ppu-blocked-reason" role="status">
            {disabledReason}
          </p>
        )}
        {!disabled && warningReason && (
          <p className="text-sm text-muted" data-testid="ppu-warning-reason" role="status">
            {warningReason}
          </p>
        )}
        {limitError && (
          <p className="text-error" data-testid="ppu-limit-error" role="alert">
            {limitError}
          </p>
        )}
        {submitError && (
          <p className="text-error" data-testid="ppu-submit-error" role="alert">
            {submitError}
          </p>
        )}
      </div>
    );
  }
);

PayPerUseForm.displayName = "PayPerUseForm";

export default React.memo(PayPerUseForm);
