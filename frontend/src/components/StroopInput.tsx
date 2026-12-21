import React, { useState, useEffect } from "react";
import { MAX_STROOPS } from "../constants";
import { stroopsToXlm, formatInteger, formatAmount, parseAmount } from "../utils/format";
import { useDebounce } from "../hooks/useDebounce";
import { useAmountDisplay } from "../hooks/useAmountDisplay";
import { validateStroopAmount } from "../utils/validation";
import type { AmountUnit } from "../utils/format";
import { useI18n } from "../i18n";

interface Props {
  label: string;
  onChange: (stroops: bigint | null) => void;
  disabled?: boolean;
  initialValue?: bigint;
  id?: string;
  testId?: string;
  isInvalid?: boolean;
  ariaDescribedBy?: string;
}

/**
 * validateStroopInput — thin wrapper around the canonical validateStroopAmount
 * that supplies a default maxStroops. Kept for backward-compatibility with
 * existing callers (e.g. amounts.test.ts) that rely on this export name and
 * signature.
 */
export function validateStroopInput(
  raw: string,
  unit: AmountUnit,
  maxStroops: bigint = MAX_STROOPS
): { stroops: bigint | null; error: string | null } {
  return validateStroopAmount(raw, unit, maxStroops);
}

// Keep the aliased export so callers that import validateStroopAmount from
// this module continue to work without changes.
export { validateStroopInput as validateStroopAmount };

export default function StroopInput({
  label,
  onChange,
  disabled,
  initialValue,
  id = "amount-input",
  testId = "amount-input",
  isInvalid,
  ariaDescribedBy,
}: Props) {
  const { unit, decimals } = useAmountDisplay();
  const { t } = useI18n();
  const { unit } = useAmountDisplay();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lastValue, setLastValue] = useState(value);
  const debouncedValue = useDebounce(value, 300);
  const [convertedStroops, setConvertedStroops] = useState<bigint | null>(null);

  // Initialize value from initialValue if provided
  useEffect(() => {
    if (initialValue !== undefined && initialValue !== null) {
      setConvertedStroops(initialValue);
      if (unit === "XLM") {
        setValue(formatAmount(initialValue, decimals));
      } else {
        setValue(initialValue.toString());
      }
    }
  }, [initialValue]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep input value in sync when the global unit preference changes
  useEffect(() => {
    if (convertedStroops !== null) {
      if (unit === "XLM") {
        setValue(formatAmount(convertedStroops, decimals));
      } else {
        setValue(convertedStroops.toString());
      }
    }
  }, [unit]); // eslint-disable-line react-hooks/exhaustive-deps
>>>> End of search

  useEffect(() => {
    if (value !== lastValue) {
      setLastValue(value);
    }
  }, [value, lastValue]);

  useEffect(() => {
    const { stroops, error: err } = validateStroopAmount(debouncedValue, unit, MAX_STROOPS);
    setConvertedStroops(stroops);
    setError(err);
    onChange(stroops);
  }, [debouncedValue, unit, onChange]);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    setValue(raw);
  }

  function handleBlur() {
    const { stroops, error: err } = validateStroopAmount(value, unit, MAX_STROOPS);
    setConvertedStroops(stroops);
    setError(err);
    onChange(stroops);
  }

  const hasAnyError = Boolean(error || isInvalid);
  const stateClass = !value ? "" : hasAnyError ? "input--error" : "input--valid";
  const errorId = `${id}-error`;

  const describedBy = ariaDescribedBy || (error ? errorId : undefined);

  const formatAlternate = (stroops: bigint): string => {
    if (unit === "XLM") {
      return t("common.stroop.alternateStroop", { amount: formatInteger(stroops) });
    } else {
      return `${formatAmount(stroops, decimals)} XLM`;
      return t("common.stroop.alternateXlm", { amount: stroopsToXlm(stroops) });
    }
  };

  // Smallest representable unit in the currently selected display unit.
  const stepValue = unit === "XLM" ? formatAmount(1n, decimals) : "1";
  const placeholderValue = unit === "XLM" ? formatAmount(5n * 10n ** BigInt(decimals), decimals) : "50000000";

  return (
    <label className="form-group" htmlFor={id}>
      <span className="form-label">
        {t("common.stroop.label", { label, unit })}
      </span>
      <input
        id={id}
        data-testid={testId}
        className={`input ${stateClass}`.trim()}
        type="number"
        min={unit === "XLM" ? stepValue : "1"}
        step={stepValue}
        placeholder={placeholderValue}
        min={unit === "XLM" ? "0.0000001" : "1"}
        step={unit === "XLM" ? "0.0000001" : "1"}
        placeholder={
          unit === "XLM"
            ? t("common.stroop.placeholderXlm")
            : t("common.stroop.placeholderStroop")
        }
        value={value}
        onChange={handleChange}
        onBlur={handleBlur}
        disabled={disabled}
        required
        aria-invalid={hasAnyError ? true : undefined}
        aria-describedby={describedBy}
      />
      {error && (
        <span id={errorId} className="text-error" role="alert">
          {error}
        </span>
      )}
      {convertedStroops !== null && !error && (
        <span className="text-muted">
          {t("common.stroop.converted", { value: formatAlternate(convertedStroops) })}
        </span>
      )}
    </label>
  );
}
