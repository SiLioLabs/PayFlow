export interface SubscribeFormValues {
  subscriber: string;
  referrer: string;
  trialDays: string;
  fee: string;
  allowance: string;
  [key: string]: string;
}

export interface SubscribeFormErrors {
  subscriber?: string;
  referrer?: string;
  trialDays?: string;
  fee?: string;
  allowance?: string;
  [key: string]: string | undefined;
}

export const MAX_TRIAL_DAYS = 365;
export const MIN_TRIAL_DAYS = 0;

/**
 * Validates a referrer address.
 * Returns an error message when invalid, or undefined when valid.
 */
export function validateReferrer(referrer: string): string | undefined {
  const value = (referrer ?? '').trim();
  if (value === '') {
    return undefined;
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    return 'Referrer must be a valid address';
  }
  return undefined;
}

/**
 * Validates the trial days input.
 * Returns an error message when invalid, or undefined when valid.
 */
export function validateTrialDays(trialDays: string | number): string | undefined {
  const raw = typeof trialDays === 'number' ? String(trialDays) : (trialDays ?? '').trim();
  if (raw === '') {
    return undefined;
  }
  if (!/^\d+$/.test(raw)) {
    return 'Trial days must be a whole number';
  }
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    return 'Trial days must be a whole number';
  }
  if (parsed < MIN_TRIAL_DAYS) {
    return `Trial days must be at least ${MIN_TRIAL_DAYS}`;
  }
  if (parsed > MAX_TRIAL_DAYS) {
    return `Trial days must be at most ${MAX_TRIAL_DAYS}`;
  }
  return undefined;
}

/**
 * Validates the subscriber address.
 */
export function validateSubscriber(subscriber: string): string | undefined {
  const value = (subscriber ?? '').trim();
  if (value === '') {
    return 'Subscriber is required';
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    return 'Subscriber must be a valid address';
  }
  return undefined;
}

/**
 * Validates the fee input.
 */
export function validateFee(fee: string | number): string | undefined {
  const raw = typeof fee === 'number' ? String(fee) : (fee ?? '').trim();
  if (raw === '') {
    return undefined;
  }
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    return 'Fee must be a number';
  }
  if (parsed < 0) {
    return 'Fee cannot be negative';
  }
  return undefined;
}

/**
 * Validates the allowance input.
 */
export function validateAllowance(allowance: string | number): string | undefined {
  const raw = typeof allowance === 'number' ? String(allowance) : (allowance ?? '').trim();
  if (raw === '') {
    return undefined;
  }
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    return 'Allowance must be a number';
  }
  if (parsed < 0) {
    return 'Allowance cannot be negative';
  }
  return undefined;
}

/**
 * Runs all field validators and returns a map of errors.
 */
export function validateSubscribeForm(values: Partial<SubscribeFormValues>): SubscribeFormErrors {
  const errors: SubscribeFormErrors = {};

  const subscriberError = validateSubscriber(values.subscriber ?? '');
  if (subscriberError) errors.subscriber = subscriberError;

  const referrerError = validateReferrer(values.referrer ?? '');
  if (referrerError) errors.referrer = referrerError;

  const trialDaysError = validateTrialDays(values.trialDays ?? '');
  if (trialDaysError) errors.trialDays = trialDaysError;

  const feeError = validateFee(values.fee ?? '');
  if (feeError) errors.fee = feeError;

  const allowanceError = validateAllowance(values.allowance ?? '');
  if (allowanceError) errors.allowance = allowanceError;

  return errors;
}

/**
 * Returns true when the form values contain no validation errors.
 */
export function fieldsAreValid(values: Partial<SubscribeFormValues>): boolean {
  const errors = validateSubscribeForm(values);
  return Object.values(errors).every((error) => !error);
}

/**
 * Parses a numeric string into a number, returning 0 for invalid input.
 */
export function parseNumeric(value: string | number | undefined | null): number {
  if (value === undefined || value === null) return 0;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Calculates the total fee for a subscription, including any referrer discount.
 */
export function calculateTotalFee(fee: string | number, referrerDiscountPercent = 0): number {
  const base = parseNumeric(fee);
  const discount = Math.min(Math.max(parseNumeric(referrerDiscountPercent), 0), 100);
  return base * (1 - discount / 100);
}

/**
 * Calculates the allowance required for a subscription over the given trial days.
 */
export function calculateAllowance(
  fee: string | number,
  trialDays: string | number,
  referrerDiscountPercent = 0
): number {
  const totalFee = calculateTotalFee(fee, referrerDiscountPercent);
  const days = Math.max(parseNumeric(trialDays), 0);
  return totalFee * days;
}

/**
 * Formats a numeric value as a currency string with the given number of decimals.
 */
export function formatFee(value: string | number, decimals = 2): string {
  const parsed = parseNumeric(value);
  return parsed.toFixed(decimals);
}