import React from 'react';
import { Modal } from './Modal';

export interface MerchantOption {
  id: string;
  name: string;
  address?: string;
}

export interface SubscribeFormValues {
  merchantId: string;
  amount: string;
  interval: string;
  trialPeriod: string;
  token: string;
  referrer: string;
}

export interface SubscribeFormErrors {
  merchantId?: string;
  amount?: string;
  interval?: string;
  trialPeriod?: string;
  token?: string;
  referrer?: string;
}

export interface MerchantFieldProps {
  value: string;
  onChange: (value: string) => void;
  merchants: MerchantOption[];
  error?: string;
  disabled?: boolean;
}

export const MerchantField: React.FC<MerchantFieldProps> = ({
  value,
  onChange,
  merchants,
  error,
  disabled,
}) => (
  <div className="form-group">
    <label htmlFor="subscribe-merchant" className="form-label">
      Merchant
    </label>
    <select
      id="subscribe-merchant"
      data-testid="subscribe-merchant-select"
      className={`form-select${error ? ' is-invalid' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'subscribe-merchant-error' : undefined}
    >
      <option value="">Select a merchant</option>
      {merchants.map((merchant) => (
        <option key={merchant.id} value={merchant.id}>
          {merchant.name}
          {merchant.address ? ` (${merchant.address})` : ''}
        </option>
      ))}
    </select>
    {error && (
      <div
        id="subscribe-merchant-error"
        data-testid="subscribe-merchant-error"
        className="form-error"
        role="alert"
      >
        {error}
      </div>
    )}
  </div>
);

export interface AmountFieldProps {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}

export const AmountField: React.FC<AmountFieldProps> = ({
  value,
  onChange,
  error,
  disabled,
}) => (
  <div className="form-group">
    <label htmlFor="subscribe-amount" className="form-label">
      Amount
    </label>
    <input
      id="subscribe-amount"
      data-testid="subscribe-amount-input"
      type="text"
      inputMode="decimal"
      className={`form-input${error ? ' is-invalid' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder="0.00"
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'subscribe-amount-error' : undefined}
    />
    {error && (
      <div
        id="subscribe-amount-error"
        data-testid="subscribe-amount-error"
        className="form-error"
        role="alert"
      >
        {error}
      </div>
    )}
  </div>
);

export interface IntervalFieldProps {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  error?: string;
  disabled?: boolean;
}

export const IntervalField: React.FC<IntervalFieldProps> = ({
  value,
  onChange,
  options,
  error,
  disabled,
}) => (
  <div className="form-group">
    <label htmlFor="subscribe-interval" className="form-label">
      Billing interval
    </label>
    <select
      id="subscribe-interval"
      data-testid="subscribe-interval-select"
      className={`form-select${error ? ' is-invalid' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'subscribe-interval-error' : undefined}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
    {error && (
      <div
        id="subscribe-interval-error"
        data-testid="subscribe-interval-error"
        className="form-error"
        role="alert"
      >
        {error}
      </div>
    )}
  </div>
);

export interface TrialPeriodFieldProps {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}

export const TrialPeriodField: React.FC<TrialPeriodFieldProps> = ({
  value,
  onChange,
  error,
  disabled,
}) => (
  <div className="form-group">
    <label htmlFor="subscribe-trial-period" className="form-label">
      Trial period (days)
    </label>
    <input
      id="subscribe-trial-period"
      data-testid="subscribe-trial-period-input"
      type="number"
      min="0"
      className={`form-input${error ? ' is-invalid' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder="0"
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'subscribe-trial-period-error' : undefined}
    />
    {error && (
      <div
        id="subscribe-trial-period-error"
        data-testid="subscribe-trial-period-error"
        className="form-error"
        role="alert"
      >
        {error}
      </div>
    )}
  </div>
);

export interface TokenFieldProps {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}

export const TokenField: React.FC<TokenFieldProps> = ({
  value,
  onChange,
  error,
  disabled,
}) => (
  <div className="form-group">
    <label htmlFor="subscribe-token" className="form-label">
      Token
    </label>
    <input
      id="subscribe-token"
      data-testid="subscribe-token-input"
      type="text"
      className={`form-input${error ? ' is-invalid' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder="Token address"
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'subscribe-token-error' : undefined}
    />
    {error && (
      <div
        id="subscribe-token-error"
        data-testid="subscribe-token-error"
        className="form-error"
        role="alert"
      >
        {error}
      </div>
    )}
  </div>
);

export interface ReferrerFieldProps {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}

export const ReferrerField: React.FC<ReferrerFieldProps> = ({
  value,
  onChange,
  error,
  disabled,
}) => (
  <div className="form-group">
    <label htmlFor="subscribe-referrer" className="form-label">
      Referrer (optional)
    </label>
    <input
      id="subscribe-referrer"
      data-testid="subscribe-referrer-input"
      type="text"
      className={`form-input${error ? ' is-invalid' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder="Referrer address"
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'subscribe-referrer-error' : undefined}
    />
    {error && (
      <div
        id="subscribe-referrer-error"
        data-testid="subscribe-referrer-error"
        className="form-error"
        role="alert"
      >
        {error}
      </div>
    )}
  </div>
);

export interface SubscribeSubmitButtonProps {
  disabled?: boolean;
  loading?: boolean;
  label?: string;
}

export const SubscribeSubmitButton: React.FC<SubscribeSubmitButtonProps> = ({
  disabled,
  loading,
  label = 'Subscribe',
}) => (
  <button
    type="submit"
    data-testid="subscribe-submit-button"
    className="btn btn-primary"
    disabled={disabled || loading}
    aria-busy={loading ? 'true' : undefined}
  >
    {loading ? 'Subscribing...' : label}
  </button>
);

export interface SubscribeConfirmModalProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  merchantName?: string;
  amount: string;
  interval: string;
  trialPeriod?: string;
  token?: string;
  referrer?: string;
  loading?: boolean;
}

export const SubscribeConfirmModal: React.FC<SubscribeConfirmModalProps> = ({
  open,
  onConfirm,
  onCancel,
  merchantName,
  amount,
  interval,
  trialPeriod,
  token,
  referrer,
  loading,
}) => {
  if (!open) {
    return null;
  }

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title="Confirm subscription"
      data-testid="subscribe-confirm-modal"
    >
      <div data-testid="subscribe-confirm-summary" className="confirm-summary">
        <dl className="summary-list">
          <dt>Merchant</dt>
          <dd data-testid="subscribe-confirm-merchant">{merchantName || '—'}</dd>
          <dt>Amount</dt>
          <dd data-testid="subscribe-confirm-amount">{amount}</dd>
          <dt>Interval</dt>
          <dd data-testid="subscribe-confirm-interval">{interval}</dd>
          {trialPeriod && (
            <>
              <dt>Trial period</dt>
              <dd data-testid="subscribe-confirm-trial-period">{trialPeriod} days</dd>
            </>
          )}
          {token && (
            <>
              <dt>Token</dt>
              <dd data-testid="subscribe-confirm-token">{token}</dd>
            </>
          )}
          {referrer && (
            <>
              <dt>Referrer</dt>
              <dd data-testid="subscribe-confirm-referrer">{referrer}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="modal-actions">
        <button
          type="button"
          data-testid="subscribe-confirm-cancel"
          className="btn btn-secondary"
          onClick={onCancel}
          disabled={loading}
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="subscribe-confirm-submit"
          className="btn btn-primary"
          onClick={onConfirm}
          disabled={loading}
          aria-busy={loading ? 'true' : undefined}
        >
          {loading ? 'Confirming...' : 'Confirm'}
        </button>
      </div>
    </Modal>
  );
};