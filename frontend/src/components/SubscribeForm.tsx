import React, { useState } from "react";
import { DEFAULT_TOKEN } from "../stellar";
import { formatAddress } from "../utils/format";
import { BILLING_INTERVALS, STROOPS_PER_XLM } from "../constants";
import IntervalSelector from "./IntervalSelector";
import BalanceDisplay from "./BalanceDisplay";
import AllowanceDisplay from "./AllowanceDisplay";
import AddressBook from "./AddressBook";
import ReferralPanel from "./ReferralPanel";
import ToastContainer from "./Toast";
import StroopInput from "./StroopInput";
import { useTranslation } from "../i18n";
import { useSubscribeForm } from "../hooks/useSubscribeForm";
import SubscribeConfirmSummary from "./SubscribeConfirmSummary";

interface Props {
  userKey: string;
  onSign: (xdr: string) => Promise<string>;
  onSuccess: () => void;
  announce?: (message: string) => void;
  isPaused?: boolean;
  /** When true, wallet mutations are disabled because the browser is offline. */
  isOffline?: boolean;
}

export default function SubscribeForm({
  userKey,
  onSign,
  onSuccess,
  announce,
  isPaused = false,
  isOffline = false,
}: Props) {
  const { t } = useTranslation();
  const [showAddressBook, setShowAddressBook] = useState(false);
  const form = useSubscribeForm({ userKey, onSign, onSuccess, announce, isPaused, isOffline });
  const {
    linkParams,
    linkNotice,
    merchant,
    setMerchant,
    amountStroops,
    setAmountStroops,
    interval,
    setInterval,
    referrer,
    setReferrer,
    tokenAddress,
    setTokenAddress,
    trialDays,
    setTrialDays,
    trialValid,
    trialDaysValue,
    showConfirm,
    setShowConfirm,
    feeBps,
    allowanceStroops,
    firstChargeAt,
    feeStroops,
    pending,
    status,
    canSubmit,
    isValidating,
    toasts,
    removeToast,
    pauseToast,
    resumeToast,
    amountString,
    merchantError,
    amountError,
    intervalError,
    referrerError,
    tokenAddressError,
    handleBlur,
    handleReferrerBlur,
    handleSubmit,
    handleConfirm,
  } = form;

  return (
    <form className="subscribe-form" onSubmit={handleSubmit} noValidate>
      <h2 className="subscribe-form__title">{t("subscribe.title")}</h2>

      <div className="form-group">
        <BalanceDisplay address={userKey} tokenId={tokenAddress} />
      </div>

      {linkNotice && (
        <p className="form-status text-muted" role="status" data-testid="referral-link-notice">
          {linkNotice}
        </p>
      )}
      {linkParams.referrer && !linkParams.selfReferral && (
        <p className="form-status" data-testid="referrer-from-link">
          Referred by <strong>{formatAddress(linkParams.referrer)}</strong>
        </p>
      )}

      {/* Referral Panel */}
      <ReferralPanel publicKey={userKey} merchant={merchant} />

      {/* Merchant Field */}
      <div className="form-group">
        <label className="form-label" htmlFor="merchant-input">
          {t("subscribe.merchant.label")}
        </label>
        <input
          id="merchant-input"
          data-testid="merchant-input"
          name="merchant"
          className="input"
          placeholder={t("subscribe.merchant.placeholder")}
          value={merchant}
          onChange={(e) => setMerchant(e.target.value)}
          onBlur={() => handleBlur("merchant")}
          aria-invalid={merchantError ? true : undefined}
          aria-describedby={merchantError ? "merchant-error" : undefined}
          autoComplete="off"
        />
        <button type="button" className="btn-secondary" onClick={() => setShowAddressBook(true)}>
          {t("subscribe.merchant.addressBook")}
        </button>
        {merchantError && (
          <span
            id="merchant-error"
            data-testid="merchant-error"
            className="error-message text-error"
            role="alert"
          >
            {merchantError}
          </span>
        )}
      </div>

      {/* Amount Field */}
      <div data-testid="amount-wrapper" onBlur={() => handleBlur("amount")}>
        <StroopInput
          label={t("subscribe.amount.label")}
          onChange={setAmountStroops}
          disabled={pending || isPaused}
          isInvalid={Boolean(amountError)}
          ariaDescribedBy={amountError ? "amount-error" : undefined}
        />
        {amountError && (
          <span
            id="amount-error"
            data-testid="amount-error"
            className="error-message text-error"
            role="alert"
          >
            {amountError}
          </span>
        )}
      </div>

      {/* Interval Field */}
      <div data-testid="interval-wrapper" onBlur={() => handleBlur("interval")}>
        <IntervalSelector
          id="interval-select"
          value={interval}
          onChange={(seconds) => {
            setInterval(seconds);
          }}
          onBlur={() => handleBlur("interval")}
        />
        {intervalError && (
          <span
            id="interval-error"
            data-testid="interval-error"
            className="error-message text-error"
            role="alert"
          >
            {intervalError}
          </span>
        )}
      </div>

      <div className="form-group">
        <label className="form-label" htmlFor="trial-days-input">
          Trial period (days, optional)
        </label>
        <input
          id="trial-days-input"
          data-testid="trial-days-input"
          name="trialDays"
          className="input"
          type="number"
          min="0"
          max="3650"
          step="1"
          value={trialDays}
          onChange={(e) => setTrialDays(e.target.value)}
          aria-invalid={!trialValid ? true : undefined}
          aria-describedby={!trialValid ? "trial-days-error" : undefined}
        />
        {!trialValid && (
          <span
            id="trial-days-error"
            data-testid="trial-days-error"
            className="error-message text-error"
            role="alert"
          >
            Enter a whole number of days between 0 and 3650.
          </span>
        )}
      </div>

      {/* Referrer Field */}
      <div className="form-group">
        <label className="form-label" htmlFor="tokenAddress-input">
          {t("subscribe.token.label")}
        </label>
        <input
          id="tokenAddress-input"
          data-testid="tokenAddress-input"
          name="tokenAddress"
          className="input"
          placeholder={t("subscribe.token.placeholder")}
          value={tokenAddress}
          onChange={(e) => setTokenAddress(e.target.value)}
          onBlur={() => handleBlur("tokenAddress")}
          aria-invalid={tokenAddressError ? true : undefined}
          aria-describedby={tokenAddressError ? "tokenAddress-error" : undefined}
          autoComplete="off"
        />
        {tokenAddressError && (
          <span
            id="tokenAddress-error"
            data-testid="tokenAddress-error"
            className="error-message text-error"
            role="alert"
          >
            {tokenAddressError}
          </span>
        )}
      </div>

      {/* Referrer / allowance */}
      <div className="form-group">
        <label className="form-label" htmlFor="referrer-input">
          {t("subscribe.referrer.label")}
        </label>
        <input
          id="referrer-input"
          data-testid="referrer-input"
          name="referrer"
          className="input"
          placeholder={t("subscribe.referrer.placeholder")}
          value={referrer}
          onChange={(e) => setReferrer(e.target.value)}
          onBlur={handleReferrerBlur}
          aria-invalid={referrerError ? true : undefined}
          aria-describedby={referrerError ? "referrer-error" : undefined}
          autoComplete="off"
        />
        {referrerError && (
          <span
            id="referrer-error"
            data-testid="referrer-error"
            className="error-message text-error"
            role="alert"
          >
            {referrerError}
          </span>
        )}
        <AllowanceDisplay userKey={userKey} subscriptionAmount={0n} refreshTrigger={0} />
        <AllowanceDisplay
          userKey={userKey}
          subscriptionAmount={BigInt(Math.round(parseFloat(amountString || "0") * STROOPS_PER_XLM))}
          refreshTrigger={0}
          tokenId={tokenAddress}
        />
      </div>

      <button
        type="submit"
        disabled={!canSubmit}
        className="btn-primary subscribe-form__submit"
        aria-busy={pending || isValidating}
        aria-label={
          isOffline
            ? t("subscribe.submit.ariaOffline")
            : isPaused
              ? t("subscribe.submit.ariaPaused")
              : undefined
        }
        title={isOffline ? t("subscribe.submit.titleOffline") : undefined}
      >
        {pending ? t("subscribe.submit.pending") : isValidating ? t("subscribe.submit.validating") : t("subscribe.submit")}
      </button>

      {status && (
        <p className={`form-status${status.startsWith("Error") ? " text-error" : ""}`}>{status}</p>
      )}

      {showAddressBook && (
        <AddressBook
          onSelect={(address) => {
            setMerchant(address);
            setShowAddressBook(false);
          }}
          onClose={() => setShowAddressBook(false)}
        />
      )}

      {showConfirm && amountStroops !== null && (
        <SubscribeConfirmSummary
          amountStroops={amountStroops}
          feeBps={feeBps}
          feeStroops={feeStroops}
          interval={interval}
          trialDays={trialDays}
          trialValid={trialValid}
          trialDaysValue={trialDaysValue}
          firstChargeAt={firstChargeAt}
          allowanceStroops={allowanceStroops}
          pending={pending}
          onConfirm={handleConfirm}
          onCancel={() => setShowConfirm(false)}
        />
      )}

      <ToastContainer
        toasts={toasts}
        onRemove={removeToast}
        onPause={pauseToast}
        onResume={resumeToast}
      />
    </form>
  );
}
