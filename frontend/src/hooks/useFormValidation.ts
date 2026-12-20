import { useState, useCallback, useRef, useEffect } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { server } from "../stellar";
import { CONTRACT_LIMITS } from "../constants";
import { useI18n } from "../i18n";
import {
  validateStroopAmount as validateStroopAmountCore,
  type StroopValidationResult,
} from "../utils/validation";

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface FormFields {
  merchant: string;
  amount: string;
  interval: number;
  tokenAddress: string;
}

export interface FormErrors {
  merchant?: string;
  amount?: string;
  interval?: string;
  tokenAddress?: string;
}

interface UseFormValidationResult {
  errors: FormErrors;
  validate: (fields: FormFields) => boolean;
  isValid: boolean;
  /** True while the async server check (`server.getAccount`) is in flight. */
  isValidating: boolean;
  /** @deprecated Alias of `isValidating`. */
  validating: boolean;
  validateAsync: (fields: FormFields) => Promise<boolean>;
  /** Aborts any in-flight async check and clears `isValidating`. */
  cancelValidation: () => void;
}

const ACCOUNT_NOT_FOUND_ERROR_KEY = "validation.accountNotFound";

const defaultTranslate = (key: string, params?: Record<string, string | number>): string => {
  const fallback: Record<string, string> = {
    "validation.amountGreaterThanZero": "Amount must be greater than 0.",
    "validation.amountExceedsMax": `Amount exceeds maximum of ${params?.max ?? ""} stroops.`,
    "validation.intervalGreaterThanZero": "Interval must be greater than 0.",
    "validation.intervalMinSeconds": `Interval must be at least ${params?.min ?? ""} seconds.`,
    "validation.addressRequired": "Address is required.",
    "validation.invalidAddress": "Invalid Stellar address or contract ID.",
    "validation.accountNotFound": "Account not found on network.",
  };
  return fallback[key] ?? key;
};

/**
 * validateStroopAmount - Validates a subscription amount entered as a decimal string.
 *
 * Delegates to the canonical validateStroopAmount in utils/validation.ts and
 * converts to the ValidationResult shape expected by this hook's callers.
 *
 * The `unit` parameter defaults to "XLM" for backward-compatibility with
 * existing callers (e.g. StroopInput.test.tsx, useFormValidation.test.ts)
 * that pass an XLM string and a maxStroops bigint without a unit argument.
 *
 * @param value - Amount as a decimal string (e.g., "12.34") in XLM units by default
 * @param maxStroops - Maximum allowed amount in stroops
 * @returns {ValidationResult} Validation outcome
 */
export function validateStroopAmount(
  value: string,
  maxStroops: bigint,
  t: (key: string, params?: Record<string, string | number>) => string = defaultTranslate
): ValidationResult {
  const num = parseFloat(value);
  if (!value || isNaN(num) || num <= 0) {
    return { valid: false, error: t("validation.amountGreaterThanZero") };
  }

  const result: StroopValidationResult = validateStroopAmountCore(value, "XLM", maxStroops);
  if (result.error !== null) {
    if (result.error.toLowerCase().includes("at most")) {
      return {
        valid: false,
        error: t("validation.amountExceedsMax", { max: maxStroops.toString() }),
      };
    }
    return { valid: false, error: result.error };
  }
  if (result.stroops === null) {
    return { valid: false, error: t("validation.amountGreaterThanZero") };
  }
  if (result.stroops > maxStroops) {
    return {
      valid: false,
      error: t("validation.amountExceedsMax", { max: maxStroops.toString() }),
    };
  }
  return { valid: true };
}

/**
 * validateInterval - Validates the subscription interval.
 *
 * @param seconds - Interval in seconds
 * @param minSeconds - Minimum allowed interval in seconds
 * @returns {ValidationResult} Validation outcome
 */
export function validateInterval(
  seconds: number,
  minSeconds: number,
  t: (key: string, params?: Record<string, string | number>) => string = defaultTranslate
): ValidationResult {
  if (!seconds || seconds <= 0) {
    return { valid: false, error: t("validation.intervalGreaterThanZero") };
  }

  if (seconds < minSeconds) {
    return {
      valid: false,
      error: t("validation.intervalMinSeconds", { min: minSeconds }),
    };
  }

  return { valid: true };
}

/**
 * validateAddress - Validates a Stellar address (Ed25519 public key or contract ID).
 *
 * Purpose:
 * - Ensures the value is non-empty.
 * - Accepts either a valid Stellar Ed25519 public key (`G…`) or a valid
 *   contract ID (`C…`).
 *
 * Side effects: none (pure function).
 *
 * @param addr - Stellar public key or contract ID to validate
 * @returns {ValidationResult} `{ valid: true }` when the address is acceptable,
 *   otherwise `{ valid: false, error }` with a human-readable message
 *
 * @example
 * validateAddress("GABC..."); // { valid: true }
 * validateAddress("");        // { valid: false, error: "Address is required." }
 */
export function validateAddress(
  addr: string,
  t: (key: string, params?: Record<string, string | number>) => string = defaultTranslate
): ValidationResult {
  if (!addr) {
    return { valid: false, error: t("validation.addressRequired") };
  }

  if (!StrKey.isValidEd25519PublicKey(addr) && !StrKey.isValidContract(addr)) {
    return { valid: false, error: t("validation.invalidAddress") };
  }

  return { valid: true };
}

/**
 * useFormValidation - Validates subscription/checkout form fields.
 *
 * Purpose:
 * - Provides synchronous validation for:
 *   - Stellar address format
 *   - Amount in stroops within protocol limits
 *   - Interval within minimum seconds
 * - Provides validateAsync, which additionally verifies that the merchant
 *   account exists on the connected Stellar RPC endpoint.
 *
 * Side effects:
 * - Performs a network RPC call via `server.getAccount` during `validateAsync`
 *   (skipped for contract IDs, which have no classic account entry).
 * - Updates React state (`errors`, `isValidating`) on validation and on
 *   async resolution/rejection.
 * - Creates and aborts `AbortController` instances to cancel superseded or
 *   stale in-flight async checks; aborts any pending check on unmount.
 *
 * @returns {Object} Form validation state and functions
 * @returns {FormErrors} returns.errors - Field-level error messages
 * @returns {(fields: FormFields) => boolean} returns.validate - Synchronously validate and populate `errors`
 * @returns {boolean} returns.isValid - True when there are no validation errors
 * @returns {boolean} returns.isValidating - True while the `validateAsync` server check is in flight
 * @returns {boolean} returns.validating - Deprecated alias of `isValidating`
 * @returns {(fields: FormFields) => Promise<boolean>} returns.validateAsync - Async validation including RPC check;
 *   resolves `false` if superseded by a newer call, cancelled, or the component unmounts
 * @returns {() => void} returns.cancelValidation - Abort a stale in-flight check (e.g. when field values change)
 *
 * @example
 * const { errors, validate, validateAsync, isValidating, cancelValidation } = useFormValidation();
 *
 * // Synchronous validation on change
 * const ok = validate(fields);
 *
 * // Async validation on submit (includes server.getAccount RPC check)
 * async function onSubmit() {
 *   if (isValidating) return;
 *   if (!(await validateAsync(fields))) return;
 *   submit();
 * }
 *
 * // Cancel a pending check when the user edits a field
 * cancelValidation();
 */
export function useFormValidation(): UseFormValidationResult {
  const { t } = useI18n();
  const [errors, setErrors] = useState<FormErrors>({});
  const [isValidating, setIsValidating] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const validate = useCallback((fields: FormFields): boolean => {
    const next: FormErrors = {};

    const addressResult = validateAddress(fields.merchant, t);
    if (!addressResult.valid) {
      next.merchant = addressResult.error;
    }

    const tokenAddressResult = validateAddress(fields.tokenAddress, t);
    if (!tokenAddressResult.valid) {
      next.tokenAddress = tokenAddressResult.error;
    }

    const amountResult = validateStroopAmount(
      fields.amount,
      CONTRACT_LIMITS.MAX_SUBSCRIPTION_AMOUNT,
      t
    );
    if (!amountResult.valid) {
      next.amount = amountResult.error;
    }

    const intervalResult = validateInterval(
      fields.interval,
      CONTRACT_LIMITS.MIN_INTERVAL_SECONDS,
      t
    );
    if (!intervalResult.valid) {
      next.interval = intervalResult.error;
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  }, [t]);

  const cancelValidation = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsValidating(false);
  }, []);

  const validateAsync = useCallback(
    async (fields: FormFields): Promise<boolean> => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;

      if (!validate(fields)) {
        setIsValidating(false);
        return false;
      }

      // Contract IDs (C…) have no classic account entry, so there is nothing to look up.
      if (!StrKey.isValidEd25519PublicKey(fields.merchant)) {
        setIsValidating(false);
        return true;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setIsValidating(true);

      try {
        await server.getAccount(fields.merchant);

        if (controller.signal.aborted) {
          return false;
        }

        // Clear merchant error if we previously set it.
        setErrors((prev: FormErrors) => {
          if (prev.merchant === t(ACCOUNT_NOT_FOUND_ERROR_KEY)) {
            const rest = { ...prev };
            delete rest.merchant;
            return rest;
          }
          return prev;
        });

        return true;
      } catch {
        if (controller.signal.aborted) {
          return false;
        }

        setErrors((prev: FormErrors) => ({
          ...prev,
          merchant: t(ACCOUNT_NOT_FOUND_ERROR_KEY),
        }));

        return false;
      } finally {
        // Only the latest, non-aborted check may settle the flag; a superseding call or
        // cancelValidation() owns it otherwise, and nothing may be set after unmount.
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsValidating(false);
        }
      }
    },
    [validate, t]
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  return {
    errors,
    validate,
    isValid: Object.keys(errors).length === 0,
    isValidating,
    validating: isValidating,
    validateAsync,
    cancelValidation,
  };
}
