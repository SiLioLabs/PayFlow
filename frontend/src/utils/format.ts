/**
 * Precision-safe stroop ↔ XLM conversion utilities.
 *
 * ## Rounding rules
 * - stroopsToXlm: truncates toward zero (floor division). The 7-decimal
 *   fractional part is derived from the remainder, so no floating-point
 *   arithmetic is used for the conversion itself.
 * - xlmToStroops: parses up to 7 decimal places and converts each part
 *   entirely with BigInt. Excess decimal places are rejected by callers.
 *
 * ## Why not Number()?
 * JS Number is a 64-bit float with 53 bits of mantissa (~9e15 safe integer).
 * Stellar's max supply is 100_000_000_000 XLM = 1e18 stroops — well above the
 * safe integer boundary. Any arithmetic on amounts in that range via Number
 * silently loses precision.
 */

import { STROOPS_PER_XLM_BIGINT, TOKEN_DECIMALS } from "../constants";

// ---------------------------------------------------------------------------
// Token-decimals-aware amount parsing / formatting (BigInt-safe)
// ---------------------------------------------------------------------------

/** Options for {@link formatAmount}. */
export interface FormatAmountOptions {
  /** BCP 47 locale tag used for thousands grouping. Defaults to "en-US". */
  locale?: string;
  /** Drop trailing fractional zeros (and a dangling decimal point). */
  trimTrailingZeros?: boolean;
  /** Apply locale-aware thousands grouping to the integer part. Defaults to true. */
  group?: boolean;
}

function assertDecimals(decimals: number, fnName: string): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new RangeError(`${fnName}: invalid decimals ${decimals}`);
  }
}

/**
 * Parse a human-readable decimal amount string into the smallest token unit
 * (bigint), e.g. parseAmount("1.5", 7) → 15_000_000n.
 *
 * The input is trimmed and must be a non-negative decimal string with at most
 * `decimals` fractional digits. No floating-point arithmetic is used: the
 * integer and fractional parts are concatenated as strings and converted once
 * with BigInt, so values up to the full i128 range round-trip exactly.
 *
 * Throws RangeError on invalid input (empty, non-numeric, multiple dots,
 * negative signs, or too many fractional digits).
 */
export function parseAmount(text: string, decimals: number): bigint {
  assertDecimals(decimals, "parseAmount");
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    throw new RangeError(`parseAmount: empty amount string`);
  }
  const pattern = decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(trimmed)) {
    throw new RangeError(`parseAmount: invalid amount string "${text}"`);
  }
  const [intStr, fracStr = ""] = trimmed.split(".");
  const fracPadded = fracStr.padEnd(decimals, "0");
  return BigInt(intStr + fracPadded);
}

/**
 * Format a bigint amount in the smallest token unit as a decimal string with
 * exactly `decimals` fractional digits, e.g. formatAmount(15_000_000n, 7) →
 * "1.5000000".
 *
 * All arithmetic is done on the decimal digit string, so values up to the full
 * i128 range (2^127 - 1) format without precision loss. Locale grouping is
 * applied to the integer part via a manual grouping pass using the locale's
 * group separator (obtained from Intl.NumberFormat.formatToParts on a small
 * sentinel value).
 */
export function formatAmount(
  value: bigint,
  decimals: number,
  options: FormatAmountOptions = {},
): string {
  assertDecimals(decimals, "formatAmount");
  const { locale = "en-US", trimTrailingZeros = false, group = true } = options;

  const negative = value < 0n;
  const abs = negative ? -value : value;
  const digits = abs.toString();

  let intStr: string;
  let fracStr: string;
  if (decimals === 0) {
    intStr = digits;
    fracStr = "";
  } else {
    const padded = digits.padStart(decimals + 1, "0");
    intStr = padded.slice(0, padded.length - decimals);
    fracStr = padded.slice(padded.length - decimals);
  }

  if (trimTrailingZeros && fracStr.length > 0) {
    fracStr = fracStr.replace(/0+$/, "");
  }

  const formattedInt = group ? groupDigits(intStr, locale) : intStr;
  const body = fracStr.length > 0 ? `${formattedInt}.${fracStr}` : formattedInt;
  return negative ? `-${body}` : body;
}

/** Group a non-negative integer digit string using the locale's group separator. */
function groupDigits(digits: string, locale: string): string {
  let sep = ",";
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(1234);
    const groupPart = parts.find((p) => p.type === "group");
    if (groupPart) sep = groupPart.value;
  } catch {
    // fall back to comma
  }
  const groups: string[] = [];
  let i = digits.length;
  while (i > 0) {
    groups.unshift(digits.slice(Math.max(0, i - 3), i));
    i -= 3;
  }
  return groups.join(sep);
}
import { STROOPS_PER_XLM_BIGINT } from "../constants";
import { t } from "../i18n";

/**
 * Truncates a Stellar address or transaction hash for display, keeping the
 * head and tail separated by an ellipsis. Defaults to 6 head / 4 tail chars.
 */
export function formatAddress(addr: string, prefixLen = 6, suffixLen = 4): string {
  if (addr.length <= prefixLen + suffixLen) return addr;
  return `${addr.slice(0, prefixLen)}…${addr.slice(-suffixLen)}`;
}

/**
 * Convert a stroop amount (bigint) to an XLM string with exactly 7 decimal
 * places, e.g. 10_000_001n → "1.0000001".
 *
 * The result never carries a unit suffix — callers append " XLM" as needed.
 * No floating-point arithmetic is used.
 */
export function stroopsToXlm(stroops: bigint): string {
  return formatAmount(stroops, TOKEN_DECIMALS, { group: false });
}

/**
 * Parse an XLM string (up to 7 decimal places) into stroops (bigint).
 *
 * Throws if the string is not a valid non-negative decimal with ≤ 7 decimal
 * places. Callers are responsible for input validation.
 */
export function xlmToStroops(xlm: string): bigint {
  try {
    return parseAmount(xlm, TOKEN_DECIMALS);
  } catch {
    throw new RangeError(`xlmToStroops: invalid XLM string "${xlm}"`);
  }
}

// ---------------------------------------------------------------------------
// Coercion helper — normalises string | number | bigint → bigint
// ---------------------------------------------------------------------------

function toBigIntStroops(stroops: string | number | bigint): bigint {
  if (typeof stroops === "bigint") return stroops;
  if (typeof stroops === "number") return BigInt(Math.trunc(stroops));
  // string: may be decimal (e.g. "10000000") or an integer literal
  return BigInt(stroops);
}

// ---------------------------------------------------------------------------
// Locale-aware formatting helpers
// ---------------------------------------------------------------------------

/**
 * Format a Date as a locale-aware date string with year, short-month, and
 * day, e.g. "Jan 15, 2025" (en-US) or "15. Jan. 2025" (de-DE).
 *
 * Pass a BCP 47 locale tag to override the browser default.
 */
export function formatDate(date: Date, locale?: string): string {
  return date.toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Format a Date as a locale-aware date + time string using the browser's
 * default representation, e.g. "1/15/2025, 3:04:05 PM" (en-US).
 *
 * Used for tooltip titles and aria-labels where a human-readable full
 * timestamp is needed.
 */
export function formatDateTime(date: Date, locale?: string): string {
  return date.toLocaleString(locale);
}

/**
 * Format a Date as a compact locale-aware date + time string using
 * dateStyle:"short" and timeStyle:"short", e.g. "1/15/25, 3:04 PM" (en-US).
 *
 * Preferred for table cells where horizontal space is limited.
 */
export function formatDateTimeShort(date: Date, locale?: string): string {
  return date.toLocaleString(locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
}

/**
 * Format a Date as a locale-aware time string showing hours and minutes,
 * e.g. "3:04 PM" (en-US) or "15:04" (de-DE).
 *
 * Used for notification timestamps and similar compact time displays.
 */
export function formatTime(date: Date, locale?: string): string {
  return date.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Format a Date as a locale-aware time string showing hours, minutes, and
 * seconds, e.g. "3:04:05 PM" (en-US).
 *
 * Used for transaction queue timestamps where second-level precision matters.
 */
export function formatTimeWithSeconds(date: Date, locale?: string): string {
  return date.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/**
 * Format a bigint or number with locale-aware thousands separators,
 * e.g. 1234567 → "1,234,567" (en-US) or "1.234.567" (de-DE).
 *
 * Uses Number() for Intl formatting only after confirming the value fits
 * safely in a 53-bit float (safe integer range). For values beyond that
 * the integer is formatted with a manual separator pass to avoid precision
 * loss.
 */
export function formatInteger(value: bigint | number, locale?: string): string {
  const n = typeof value === "bigint" ? value : BigInt(Math.trunc(value));
  return formatAmount(n, 0, { locale, group: true });
}

// ---------------------------------------------------------------------------
// Display utilities
// ---------------------------------------------------------------------------

/** Display unit for amounts across the UI. */
export type AmountUnit = "XLM" | "STROOP";

/**
 * Format a stroop amount for display according to the requested unit.
 *
 * - "XLM": uses BigInt division to produce a 7-decimal string, then adds
 *   comma thousands separators on the integer part.
 * - "STROOP": returns the raw integer with comma thousands separators.
 *
 * No Number() is used for the conversion arithmetic — only for Intl formatting
 * of the already-correct integer part (which is safe because the integer part
 * of any displayable XLM balance fits comfortably in 53-bit float range).
 */
export function displayAmount(stroops: string | number | bigint, unit: AmountUnit): string {
  const n = toBigIntStroops(stroops);

  if (unit === "XLM") {
    return `${formatAmount(n, TOKEN_DECIMALS, { group: true })} XLM`;
  }

  // STROOP: raw integer with comma separators
  return `${formatAmount(n, 0, { group: true })} STROOP`;
    const xlmStr = stroopsToXlm(n); // e.g. "1234567.0000001"
    const dotIdx = xlmStr.indexOf(".");
    const intPart = xlmStr.slice(0, dotIdx);
    const fracPart = xlmStr.slice(dotIdx + 1);
    const formattedInt = formatInteger(BigInt(intPart));
    return t("common.format.xlmAmount", { amount: `${formattedInt}.${fracPart}` });
  }

  // STROOP: raw integer with comma separators
  return t("common.format.stroopAmount", { amount: formatInteger(n) });
}

/**
 * Thin wrapper kept for components that need a plain "N.NNNNNNN XLM" string
 * without the unit toggle context (e.g. sparkline tooltips, allowance display).
 * Replaces the old Number(BigInt(stroops))/1e7 implementation.
 */
export function formatXlm(stroops: string | bigint): string {
  const n = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  return `${formatAmount(n, TOKEN_DECIMALS, { group: false })} XLM`;
  return t("common.format.xlmAmount", { amount: stroopsToXlm(n) });
}

/**
 * Progress percentage for daily limit (0-100). Returns 0 when limit is null or zero.
 */
export function dailyLimitProgress(spent: bigint, limit: bigint | null): number {
  if (limit === null || limit <= 0n) return 0;
  const pct = Number((spent * 100n) / limit);
  return Math.min(100, Math.max(0, pct));
}

/**
 * Whether a pay-per-use amount would exceed the remaining daily budget.
 */
export function exceedsRemaining(amount: bigint | null, remaining: bigint | null): boolean {
  if (amount === null || remaining === null) return false;
  return amount > remaining;
}
