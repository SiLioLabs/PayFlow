/** localStorage key under which the user's custom RPC URL is persisted. */
export const CUSTOM_RPC_URL_KEY = "flowpay_custom_rpc_url";

/** Read and parse the stored custom RPC URL. Returns null on missing/invalid. */
export function readCustomRpcUrl(): string | null {
  try {
    const raw = localStorage.getItem(CUSTOM_RPC_URL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as string;
    return parsed && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/** Stroops in 1 XLM (Number form — safe for display arithmetic). */
export const STROOPS_PER_XLM = 10_000_000;
/** Stroops in 1 XLM (BigInt form — required for precision-safe conversions). */
export const STROOPS_PER_XLM_BIGINT = BigInt(STROOPS_PER_XLM);
export const MIN_STROOPS = 1n;

/** Default token decimals (XLM SAC uses 7). */
export const TOKEN_DECIMALS = 7;

/** Decimals supported by the contract's SAC tokens. */
const SUPPORTED_TOKEN_DECIMALS = [6, 7, 18] as const;

/** Module-level cache so the configured token decimals are read only once. */
let cachedTokenDecimals: number | null = null;

/**
 * Read the configured SAC token decimals once and validate it is one of
 * 6, 7 or 18, falling back to 7 when unset or invalid.
 */
export function readTokenDecimals(): number {
  if (cachedTokenDecimals !== null) return cachedTokenDecimals;

  let decimals: number = TOKEN_DECIMALS;
  try {
    const raw =
      typeof import.meta !== "undefined"
        ? (import.meta as { env?: Record<string, string | undefined> }).env
            ?.VITE_TOKEN_DECIMALS
        : undefined;
    if (raw !== undefined && raw !== "") {
      const parsed = Number(raw);
      if (
        Number.isInteger(parsed) &&
        (SUPPORTED_TOKEN_DECIMALS as readonly number[]).includes(parsed)
      ) {
        decimals = parsed;
      }
    }
  } catch {
    decimals = TOKEN_DECIMALS;
  }

  cachedTokenDecimals = decimals;
  return decimals;
}

/** Return 10n ** BigInt(decimals) so callers can scale without floating point. */
export function decimalsToScale(decimals: number): bigint {
  return 10n ** BigInt(decimals);
}

/** Seconds in a day — mirrors MIN_INTERVAL_SECONDS in CONTRACT_LIMITS. */
export const SECONDS_PER_DAY = 86_400;
/** Seconds in a 7-day week. */
export const SECONDS_PER_WEEK = 604_800;
/** Seconds in a 30-day "month" (the billing cycle approximation used by the UI). */
export const SECONDS_PER_MONTH = 2_592_000;
// Generic UI ceiling: 9e15 stays within Number.MAX_SAFE_INTEGER for XLM conversion.
// Contract actions also enforce the lower caps below, mirrored from contract/src/lib.rs.
export const MAX_STROOPS = 9_000_000_000_000_000n;

/**
 * Billing interval options. `labelKey` is an i18n catalog key (see
 * `src/i18n/en.ts`); `label` is retained for non-React callers and mirrors the
 * English catalog text exactly.
 */
export const BILLING_INTERVALS = [
  { label: "Daily", labelKey: "common.intervals.daily", value: SECONDS_PER_DAY },
  { label: "Weekly", labelKey: "common.intervals.weekly", value: SECONDS_PER_WEEK },
  { label: "Monthly (~30d)", labelKey: "common.intervals.monthly", value: SECONDS_PER_MONTH },
] satisfies { label: string; labelKey: string; value: number }[];

export const DEFAULT_EXPIRATION_LEDGER = 30;

/**
 * Hard limits enforced by the on-chain contract.
 *
 * Source of truth: `contract/src/caps.rs` (batch and page caps) together with
 * the amount/interval guards in `contract/src/lib.rs`. The operator-facing table
 * built from the batch caps lives in `docs/LIMITS.md`; `node
 * scripts/emit-caps-table.mjs --check` fails the build's doc check when the two
 * disagree.
 *
 * Frontend callers must read these values from here rather than re-declaring
 * them, so a cap change on the contract side propagates to the UI in one place.
 */
export const CONTRACT_LIMITS = {
  /** Max `amount` accepted by `pay_per_use()` — contract/src/lib.rs. */
  MAX_PAY_PER_USE_AMOUNT: 100_000_000_000n,
  /** Max `amount` accepted by `subscribe()` — contract/src/lib.rs. */
  MAX_SUBSCRIPTION_AMOUNT: 100_000_000_000_000n,
  /** Min `interval` (seconds) accepted by `subscribe()` — one day. */
  MIN_INTERVAL_SECONDS: SECONDS_PER_DAY,
  /**
   * Max addresses per `batch_pause_subscriptions` / `batch_cancel` call.
   * Mirrors `caps::MAX_BATCH_PAUSE_SUBSCRIPTIONS` in contract/src/caps.rs.
   */
  MAX_BATCH_PAUSE: 25,
  /**
   * Max addresses per `whitelist_batch_add` / `whitelist_batch_remove` call.
   * Mirrors `caps::MAX_WHITELIST_BATCH_SIZE` in contract/src/caps.rs.
   */
  MAX_BATCH_WHITELIST: 50,
  /**
   * Max `label` (UTF-8 bytes) accepted by `set_metadata()` —
   * `label.len() > 64` panics with `MetadataLabelTooLong` (#14) in
   * contract/src/subscription_metadata.rs.
   */
  MAX_METADATA_LABEL_BYTES: 64,
  /**
   * Min `additional_seconds` accepted by `extend_trial()` — zero panics with
   * `IntervalMustBePositive` (#3) in contract/src/trial.rs. The UI works in
   * whole days, so its own floor (1 day) sits above this contract minimum.
   */
  MIN_TRIAL_EXTENSION_SECONDS: 1,
  /**
   * Max `additional_seconds` per `extend_trial()` call — 90 days in seconds.
   * Exceeding it panics with `TrialExtensionExceedsMaximum` (#48) in
   * contract/src/trial.rs (`MAX_TRIAL_EXTENSION`).
   */
  MAX_TRIAL_EXTENSION_SECONDS: 90 * 24 * 60 * 60,
  /**
   * Max trial end distance from "now" enforced by `extend_trial()` — 365 days
   * in seconds (`MAX_TOTAL_TRIAL` in contract/src/trial.rs), so chained
   * extensions can never grant an effectively unlimited free subscription.
   */
  MAX_TOTAL_TRIAL_SECONDS: 365 * 24 * 60 * 60,
   * Bounds for `set_max_batch_size()` — mirrors the contract setter's
   * accepted range so the Limits panel can validate before submitting.
   */
  MAX_BATCH_SIZE_MIN: 1,
  MAX_BATCH_SIZE_MAX: 100,
  /**
   * Bounds for `set_min_interval()` (seconds) — mirrors the contract setter's
   * accepted range. The lower bound is one day.
   */
  MIN_INTERVAL_SECONDS_MIN: SECONDS_PER_DAY,
  MIN_INTERVAL_SECONDS_MAX: SECONDS_PER_WEEK,
  /**
   * Bounds for `set_max_pause_seconds()` (seconds) — mirrors the contract
   * setter's accepted range.
   */
  MAX_PAUSE_SECONDS_MIN: SECONDS_PER_DAY,
  MAX_PAUSE_SECONDS_MAX: SECONDS_PER_MONTH,
  /**
   * Bounds for `set_global_volume_cap()` (stroops) — mirrors the contract
   * setter's accepted range.
   */
  GLOBAL_VOLUME_CAP_MIN: 1n,
  GLOBAL_VOLUME_CAP_MAX: MAX_STROOPS,
  /**
   * Bounds for `set_fee_bounds()` (basis points, 10_000 bps = 100%) — mirrors
   * the contract setter's accepted range.
   */
  FEE_BOUNDS_MIN_BPS: 0,
  FEE_BOUNDS_MAX_BPS: 10_000,
} as const;

/** Hard cap on the number of entries persisted to the address book. */
export const MAX_ADDRESS_BOOK_ENTRIES = 250;

/**
 * Contract ABI version range this UI build is compatible with.
 *
 * Single source of truth for the compatibility classifier: the UI reads
 * `get_version()` / `get_schema_version()` from the connected contract and
 * compares the parsed major/minor pair against this range.
 *
 * - Same major, minor within [minMinor, maxMinor] → compatible.
 * - Same major, minor outside the range → minor mismatch (non-blocking banner).
 * - Major outside [minMajor, maxMajor] → incompatible (blocking banner).
 */
export const SUPPORTED_CONTRACT_VERSION = {
  minMajor: 1,
  maxMajor: 1,
  minMinor: 0,
  maxMinor: 9,
} as const;

export type SupportedContractVersion = typeof SUPPORTED_CONTRACT_VERSION;

/** Parsed contract version, as returned by the contract's version getters. */
export interface ContractVersion {
  major: number;
  minor: number;
  patch?: number;
}

export type ContractVersionCompatibility =
  | "compatible"
  | "minor-mismatch"
  | "incompatible";

/**
 * Classify a contract version against {@link SUPPORTED_CONTRACT_VERSION}.
 *
 * Returns `"incompatible"` when the major version falls outside the supported
 * range, `"minor-mismatch"` when the major matches but the minor is outside
 * the supported range, and `"compatible"` otherwise.
 */
export function classifyContractVersion(
  version: ContractVersion,
  supported: SupportedContractVersion = SUPPORTED_CONTRACT_VERSION,
): ContractVersionCompatibility {
  if (version.major < supported.minMajor || version.major > supported.maxMajor) {
    return "incompatible";
  }
  if (version.minor < supported.minMinor || version.minor > supported.maxMinor) {
    return "minor-mismatch";
  }
  return "compatible";
}

/** Human-readable rendering of a supported version range, e.g. "1.0 – 1.9". */
export function formatSupportedContractVersion(
  supported: SupportedContractVersion = SUPPORTED_CONTRACT_VERSION,
): string {
  return `${supported.minMajor}.${supported.minMinor} – ${supported.maxMajor}.${supported.maxMinor}`;
}

/** Human-readable rendering of a contract version, e.g. "1.4.2" or "1.4". */
export function formatContractVersion(version: ContractVersion): string {
  return version.patch === undefined
    ? `${version.major}.${version.minor}`
    : `${version.major}.${version.minor}.${version.patch}`;
}