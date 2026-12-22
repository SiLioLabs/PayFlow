/**
 * Customer-facing messages for FlowPay contract errors.
 *
 * Plain-language Q&A for these messages: `docs/FAQ.md`
 * (every code below is reachable from an FAQ answer).
 *
 * CANONICAL SOURCE: `contract/src/errors.rs` — the `ContractError` enum is the
 * wire contract for every numeric code below. This map derives from it and is
 * checked against it: `src/utils/errors.test.ts` parses `errors.rs` at test
 * time and fails if a code is missing here, duplicated here, or mapped to two
 * different messages. Change a variant there and that test fails here.
 *
 * Conformance table (code → `ContractError` variant):
 *
 *    1 AlreadyInitialized              17 SubscriptionPaused         33 InvalidVolumeCap
 *    2 AmountMustBePositive           18 ContractPaused             34 InvalidFeeBounds
 *    3 IntervalMustBePositive         19 IntervalTooShort           35 FeeOutOfBoundsAtCommit
 *    4 NoSubscriptionFound            20 BatchTooLarge              36 ArithmeticOverflow
 *    5 SubscriptionInactive            21 ZeroBalanceAvailable       37 Reserved37 (reserved)
 *    6 IntervalNotElapsed             22 MerchantFrozen             38 RefundMerchantMismatch
 *    7 NotInitialized                 23 NoPendingProposal          39 RefundAmountMustBePositive
 *    8 InsufficientAllowance          24 SubscriptionAlreadyActive  40 InsufficientMerchantBalance
 *    9 GracePeriodElapsed             25 DailyLimitExceeded         41 CannotClearActiveSubscriber
 *   10 MerchantNotWhitelisted         26 InvalidFeeCollector        42 SchemaMigrationRequired
 *   11 SelfReferral                   27 InvalidPauseExpiry         43 ResumeGraceLapsed
 *   12 InvalidTokenAddress            28 GlobalVolumeExceeded       44 AdminAlreadySet
 *   13 InvalidFeeBps                  29 InvalidBatchSize           45 NoPendingAdmin
 *   14 MetadataLabelTooLong           30 ContractPausedError (dep.) 31 Reserved31 (reserved)
 *   15 AmountExceedsMaximum           32 InvalidRecipient
 *   16 SubscriptionNotActive          —
 *   46 IntervalExceedsMaximum
 *   47 FreezeReasonTooLong
 *   48 TrialExtensionExceedsMaximum
 *   54 SkipCooldownActive
 *   50 NoLastChargeToRefund
 *   53 MigrationIncomplete
 *   51 TrialAlreadyUsed
 *   52 MigrationIncomplete
 *   53 InvalidKeeperTipBps
 *   54 InvalidAdminAddress
 *   48 MigrationIncomplete
 *   49 InvalidKeeperTipBps
 *   52 InvalidAdminAddress
 *   51 TrialAlreadyUsed               (ContractErrorExt)
 *   52 MigrationIncomplete            (ContractErrorExt)
 *   53 InvalidKeeperTipBps            (ContractErrorExt)
 *   54 InvalidAdminAddress            (ContractError)
 *   55 InvalidMerchantFeeBps          (ContractErrorExt)
 *   56 PauseExceedsMaxDuration        (ContractErrorExt)
 *   57 InvalidEndCondition            (ContractErrorExt)
 *   62 AmountBelowMinimum              (ContractErrorExt)
 *   63 PendingProposalExpired        (ContractErrorExt)
 *   64 PauseReasonTooLong             (ContractErrorExt)
 *   65 MerchantNameTooLong            (ContractErrorExt)
 *   66 MerchantMetadataHashTooLong    (ContractErrorExt)
 *   67 AdditionalSubscriptionLimitReached (ContractErrorExt)
 *   64 ReferralRewardAlreadyWithdrawn (ContractErrorExt)
 *   64 InvalidGracePeriodBounds      (ContractErrorExt)
 *   65 MerchantGracePeriodOutOfBounds (ContractErrorExt)
 *   56 SubscriptionIdAlreadyExists    (ContractErrorExt)
 *   57 Unauthorized                   (ContractErrorExt)
 *   58 NonceAlreadyUsed               (ContractErrorExt)
 *   59 InvalidOperatorAddress         (ContractErrorExt)
 *   60 PauseExceedsMaxDuration        (ContractErrorExt)
 *   61 InvalidEndCondition            (ContractErrorExt)
 *   62 AmountBelowMinimum             (ContractErrorExt)
 *   63 PendingProposalExpired         (ContractErrorExt)
 *   64 PauseReasonTooLong             (ContractErrorExt)
 *   65 MerchantNameTooLong            (ContractErrorExt)
 *   66 MerchantMetadataHashTooLong    (ContractErrorExt)
 *
 * Codes 51 and 53+ live in the `ContractErrorExt` enum because Soroban caps an
 * exported error enum at 50 cases; the numbering is one shared catalog.
 *
 * Codes 30, 31 and 37 (deprecated / reserved) are documented
 * and mapped, not dropped — see the inline notes at those codes below.
 */
export const CONTRACT_ERRORS: Record<string, string> = {
  // ── Canonical contract codes ───────────────────────────────────────────────
  // One key per code, `error(contract, #N)`. These keys are lowercase because
  // `friendlyError` lowercases the raw error before matching: a capitalised key
  // such as "error(Contract, #18)" can never match anything, which is how a
  // second, contradictory message for code 18 survived here.
  "error(contract, #1)": "Contract is already set up.",
  "error(contract, #2)": "Amount must be greater than zero.",
  "error(contract, #3)": "Billing interval must be greater than zero.",
  "error(contract, #4)": "No subscription found. Please subscribe first.",
  "error(contract, #5)": "This subscription has been cancelled.",
  "error(contract, #6)": "Your next charge date hasn't arrived yet.",
  "error(contract, #7)": "Contract is not set up yet. Service temporarily unavailable.",
  "error(contract, #8)": "Increase your token allowance and try again.",
  "error(contract, #9)": "This subscription lapsed. Please subscribe again.",
  "error(contract, #10)": "This merchant is not whitelisted. Ask the protocol admin to add them first.",
  "error(contract, #11)": "You cannot refer yourself.",
  "error(contract, #12)": "Invalid token address.",
  "error(contract, #13)": "Invalid fee configuration.",
  "error(contract, #14)": "Label must be 64 bytes or fewer.",
  "error(contract, #15)": "Amount exceeds maximum.",
  "error(contract, #16)": "Subscription is not active.",
  "error(contract, #17)": "Resume your subscription to continue.",
  // Code 18 is ContractPaused (admin pause). It previously carried two different
  // messages; the one below is the single canonical wording and matches the
  // legacy "contract paused" string variants further down.
  "error(contract, #18)": "Payments are temporarily paused by the contract administrator.",
  "error(contract, #19)": "Interval is too short.",
  "error(contract, #20)": "Batch too large.",
  "error(contract, #21)": "You have no withdrawable revenue yet.",
  "error(contract, #22)": "This merchant is temporarily unavailable.",
  "error(contract, #23)": "No pending proposal.",
  "error(contract, #24)": "Destination already has an active subscription.",
  "error(contract, #25)": "Daily spending limit reached. Try a smaller amount or wait.",
  "error(contract, #26)": "Invalid fee collector.",
  "error(contract, #27)": "Pick a pause end time in the future.",
  "error(contract, #28)": "Protocol capacity reached; try later.",
  "error(contract, #29)": "Invalid batch size.",
  // Code 30 `ContractPausedError` — DEPRECATED alias of ContractPaused (18).
  // Documented, not dropped: a contract deployed before the alias was retired
  // can still emit it, and an unmapped code falls through to the raw panic text.
  // It previously carried two further messages ("Service temporarily
  // unavailable." and the admin-pause text) under different key casings.
  "error(contract, #30)": "Payments are temporarily paused by the contract administrator.",
  // Code 31 `Reserved31` — reserved gap in the catalog, never emitted.
  "error(contract, #31)": "This error code is reserved and is not used by the current contract.",
  "error(contract, #32)": "Invalid recipient.",
  "error(contract, #33)": "Invalid volume cap.",
  "error(contract, #34)": "Invalid fee bounds.",
  "error(contract, #35)": "Fee out of bounds at commit.",
  "error(contract, #36)": "Arithmetic overflow.",
  // Code 37 — `Reserved37`, a deprecated variant that only holds
  // this slot so it is never reused; never emitted. Kept mapped so a stray 37 cannot reach the
  // user as raw panic text.
  "error(contract, #37)": "This error code is not used by the current contract.",
  "error(contract, #38)": "Refund can only be issued by the subscription's merchant.",
  "error(contract, #39)": "Prorated refund amount is zero; nothing to refund.",
  "error(contract, #40)": "Merchant has insufficient balance to fund this refund.",
  "error(contract, #41)": "Cannot clear active subscriber.",
  "error(contract, #42)": "Contract storage must be migrated before this operation.",
  "error(contract, #43)": "Subscription grace period has lapsed; please re-subscribe.",
  "error(contract, #44)": "Contract admin is already set.",
  // 45 `NoPendingAdmin` — `accept_admin` called with no staged transfer.
  "error(contract, #45)": "There is no pending admin transfer to accept.",
  "error(contract, #46)": "Billing interval must not exceed 400 years.",
  "error(contract, #47)": "Merchant freeze reason must be 128 bytes or fewer.",
  "error(contract, #48)": "Trial extension exceeds the maximum allowed duration.",
  "error(contract, #49)": "You can only skip one billing cycle per interval.",
  "error(contract, #50)": "There is no charge available to refund.",
  // 51 `TrialAlreadyUsed` — a (user, merchant) pair already consumed its one
  // trial (cancel + re-subscribe cannot reset eligibility).
  "error(contract, #51)": "You've already used your free trial with this merchant.",
  // 52 `MigrationIncomplete` — `finalize_migration` before every account is migrated.
  "error(contract, #52)": "Storage migration is not finished yet; process every account first.",
  // 53 `InvalidKeeperTipBps` — keeper tip set above the 5000 bps cap.
  "error(contract, #53)": "Keeper tip must be at most 5000 bps (half of the protocol fee).",
  // 54 `InvalidAdminAddress` — admin transfer target is the current admin or this contract.
  "error(contract, #54)": "Choose an admin address different from the current admin and contract.",
  "error(contract, #55)": "Merchant fee must be within the configured protocol fee bounds.",
  "error(contract, #56)": "Subscription ID is already in use.",
  "error(contract, #57)": "This action requires the contract admin or operator.",
  "error(contract, #58)": "This nonce has already been used.",
  "error(contract, #59)": "Operator cannot be the contract address.",
  "error(contract, #60)": "Pause length exceeds the maximum the admin has configured.",
  "error(contract, #61)": "Subscription end conditions must allow at least one future charge.",
  // 62–64 `ContractErrorExt` — merchant-defined plans (issue #1600).
  "error(contract, #62)": "This subscription plan was not found.",
  "error(contract, #63)": "This plan ID is already used by this merchant.",
  "error(contract, #64)": "This subscription plan is no longer available to new subscribers.",
  // 62 `AmountBelowMinimum` — amount is below the configured contract minimum.
  "error(contract, #62)": "Amount is below the contract's configured minimum.",
  // 64 `PauseReasonTooLong` — pause reason exceeds MAX_PAUSE_REASON_BYTES (128).
  "error(contract, #64)": "Pause reason must be 128 bytes or fewer.",
  // 65 `MerchantNameTooLong` — merchant profile name exceeds 64 bytes.
  "error(contract, #65)": "Merchant name must be 64 bytes or fewer.",
  // 66 `MerchantMetadataHashTooLong` — merchant profile metadata hash exceeds 128 bytes.
  "error(contract, #66)": "Merchant metadata hash must be 128 bytes or fewer.",
  // 67 `AdditionalSubscriptionLimitReached` — per-user additional subscription cap reached.
  "error(contract, #67)": "You have reached the maximum number of additional subscriptions for this account.",
  // 63 `PendingProposalExpired` — commit_fee after the fee proposal TTL elapsed.
  "error(contract, #63)": "The pending fee proposal expired; propose it again and commit promptly.",
  // 64 `ReferralRewardAlreadyWithdrawn` — the by-ID refund cannot reverse a paid reward.
  "error(contract, #64)": "This charge cannot be refunded because its referral reward was already withdrawn.",
  // 64 `InvalidGracePeriodBounds` — set_grace_period_bounds with min > max or max above u64::MAX / 2.
  "error(contract, #64)": "Grace period bounds are invalid: the minimum must not exceed the maximum.",
  // 65 `MerchantGracePeriodOutOfBounds` — set_merchant_grace_period outside admin bounds.
  "error(contract, #65)": "Merchant grace period must be within the configured bounds.",
  "error(contract, #54)": "errors.contract.invalidAdminAddress",
  "error(contract, #55)": "errors.contract.invalidMerchantFeeBps",
  "error(contract, #56)": "errors.contract.pauseExceedsMaxDuration",
  "error(contract, #57)": "errors.contract.invalidEndCondition",
  "error(contract, #58)": "errors.contract.nonceAlreadyUsed",
  "error(contract, #59)": "errors.contract.operatorCannotBeContract",
  "error(contract, #60)": "errors.contract.pauseExceedsMaxDuration",
  "error(contract, #61)": "errors.contract.invalidEndCondition",
  // 64 `PauseReasonTooLong` — pause reason exceeds MAX_PAUSE_REASON_BYTES (128).
  "error(contract, #64)": "Pause reason must be 128 bytes or fewer.",
  // 65 `MerchantNameTooLong` — merchant profile display name over 64 bytes.
  "error(contract, #65)": "Merchant profile name must be 64 bytes or fewer.",
  // 66 `MerchantMetadataHashTooLong` — merchant profile metadata hash over 128 bytes.
  "error(contract, #66)": "Merchant profile metadata hash must be 128 bytes or fewer.",

  // ── Bare-code aliases ──────────────────────────────────────────────────────
  // For transports that surface just the number ("#18", "ContractError #18").
  // Every alias repeats its code's canonical message verbatim — the conformance
  // test asserts that, so an alias can never drift into a second wording.
  //
  // Only two-digit codes are aliased. `friendlyError` matches by substring, so
  // a bare "#2" would also match "error(contract, #24)" and report the wrong
  // condition; every single-digit code (1–9) is a prefix of a two-digit one.
  "#10": "This merchant is not whitelisted. Ask the protocol admin to add them first.",
  "#18": "Payments are temporarily paused by the contract administrator.",
  "#21": "You have no withdrawable revenue yet.",
  "#24": "Destination already has an active subscription.",
  "#30": "Payments are temporarily paused by the contract administrator.",

  // ── Legacy string variants ────────────────────────────────────────────────
  // Pre-typed-error panic strings from older deployments, kept for wire
  // compatibility. These are a separate namespace from the numeric codes above
  // and keep their original wording.
  "interval not elapsed yet": "Your next charge date hasn't arrived yet.",
  "subscription is not active": "This subscription has been cancelled.",
  "no subscription found": "No subscription found. Please subscribe first.",
  "already initialized": "Contract is already set up.",
  "amount must be positive": "Amount must be greater than zero.",
  "interval must be positive": "Billing interval must be greater than zero.",
  intervalexceedsmaximum: "Billing interval must not exceed 400 years.",
  "contract paused": "Payments are temporarily paused by the contract administrator.",
  "contractpaused": "Payments are temporarily paused by the contract administrator.",
  // Pre-`initialize` admin reads now abort with the typed
  // `error(contract, #7)` (NotInitialized) instead of the old
  // "admin not set" host panic string, so no string key is needed here.
  "merchantnotwhitelisted": "This merchant is not whitelisted. Ask the protocol admin to add them first.",
  "merchant not whitelisted": "This merchant is not whitelisted. Ask the protocol admin to add them first.",
  "zerobalanceavailable": "You have no withdrawable revenue yet.",
  require_auth: "Wallet authorization required. Connect as the contract admin.",
  entryexpired:
    "Your subscription data has been archived by the Stellar network. Use Restore to recover it.",
  archived:
    "Your subscription data has been archived by the Stellar network. Use Restore to recover it.",
  "-32700":
    "Your subscription data has been archived by the Stellar network. Use Restore to recover it.",
};

export function friendlyError(raw: string): string {
  const normalized = raw.toLowerCase();

  for (const [panic, message] of Object.entries(CONTRACT_ERRORS)) {
    if (normalized.includes(panic)) {
      return message;
    }
  }

  return raw;
}

/**
 * Extract a canonical contract error code from a raw RPC/simulation message.
 *
 * Returns the code in `#N` form so it can be matched against both
 * `CONTRACT_ERRORS["error(contract, #N)"]` and the bare-code aliases.
 */
/**
 * Returns the canonical user-facing message for a numeric contract error code.
 * Use this when the UI can detect a contract condition before signing, so the
 * client-side wording matches what the contract would report.
 */
export function contractErrorMessage(code: number): string {
  return CONTRACT_ERRORS[`error(contract, #${code})`] ?? `Contract error #${code}.`;
}

export function extractContractErrorCode(raw: string): string | null {
  const contractMatch = raw.match(/error\(\s*contract\s*,\s*#(\d+)\s*\)/i);
  if (contractMatch) return `#${contractMatch[1]}`;

  const bareMatch = raw.match(/#(\d+)\b/);
  if (bareMatch) return `#${bareMatch[1]}`;

  return null;
}
