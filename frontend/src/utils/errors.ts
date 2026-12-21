/**
 * Customer-facing messages for FlowPay contract errors.
 *
 * Plain-language Q&A for these messages: `docs/FAQ.md`
 * (every code below is reachable from an FAQ answer).
 *
 * CANONICAL SOURCE: `contract/src/errors.rs` — `ContractError` and
 * `ContractErrorExt` together are the wire contract for every numeric code
 * below. This map derives from them and is
 * checked against it: `src/utils/errors.test.ts` parses `errors.rs` at test
 * time and fails if a code is missing here, duplicated here, or mapped to two
 * different messages. Change a variant there and that test fails here.
 *
 * Conformance table (code → `ContractError` / `ContractErrorExt` variant):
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
 *   14 MetadataLabelTooLong           30 ContractPausedError (dep.) 46 IntervalExceedsMaximum
 *   15 AmountExceedsMaximum           31 Reserved31 (reserved)      47 FreezeReasonTooLong
 *   16 SubscriptionNotActive          32 InvalidRecipient           48 TrialExtensionExceedsMaximum
 *   49 SkipCooldownActive              50 NoLastChargeToRefund       54 InvalidAdminAddress (base)
 *   51 TrialAlreadyUsed (Ext)          52 MigrationIncomplete (Ext)  53 InvalidKeeperTipBps (Ext)
 *   55 InvalidMerchantFeeBps (Ext)     56 SubscriptionIdAlreadyExists (Ext) 57 Unauthorized (Ext)
 *   58 NonceAlreadyUsed (Ext)          59 InvalidOperatorAddress (Ext) 60 PauseExceedsMaxDuration (Ext)
 *   61 InvalidEndCondition (Ext)
 *   14 MetadataLabelTooLong           30 ContractPausedError (dep.) 31 Reserved31 (reserved)
 *   15 AmountExceedsMaximum           32 InvalidRecipient
 *   16 SubscriptionNotActive          —
 *   46 IntervalExceedsMaximum
 *   47 FreezeReasonTooLong
 *   48 TrialExtensionExceedsMaximum
 *   49 SkipCooldownActive
 *   50 NoLastChargeToRefund
 *   51 TrialAlreadyUsed
 *   52 MigrationIncomplete
 *   53 InvalidKeeperTipBps
 *   54 InvalidAdminAddress
 *   55 InvalidMerchantFeeBps          (ContractErrorExt)
 *   56 SubscriptionIdAlreadyInUse     (ContractErrorExt)
 *   57 UnauthorizedAdminAction        (ContractErrorExt)
 *   58 NonceAlreadyUsed               (ContractErrorExt)
 *   59 InvalidOperatorAddress         (ContractErrorExt)
 *   60 PauseExceedsMaxDuration        (ContractErrorExt)
 *   61 InvalidEndCondition            (ContractErrorExt)
 *
 * Codes 51+ live in the `ContractErrorExt` enum because Soroban caps an
 * exported error enum at 50 cases; the numbering is one shared catalog.
 *
 * Codes 30, 31 and 37 (deprecated / reserved) are documented
 * and mapped, not dropped — see the inline notes at those codes below.
 */
/**
 * Catalog keys for the customer-facing messages of FlowPay contract errors.
 *
 * Every value here is an i18n catalog key (see `src/i18n/en.ts`); callers
 * render the message with `t(key)`. The English text for each key lives in the
 * catalog and is unchanged from the previous inline wording.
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
 *   53 MigrationIncomplete            (ContractErrorExt)
 *   54 InvalidKeeperTipBps            (ContractErrorExt)
 *   55 InvalidMerchantFeeBps          (ContractErrorExt)
 *   56 PauseExceedsMaxDuration        (ContractErrorExt)
 *   57 InvalidEndCondition            (ContractErrorExt)
 *   62 AmountBelowMinimum              (ContractErrorExt)
 *   63 PendingProposalExpired        (ContractErrorExt)
 *   64 PauseReasonTooLong             (ContractErrorExt)
 *   65 MerchantNameTooLong            (ContractErrorExt)
 *   66 MerchantMetadataHashTooLong    (ContractErrorExt)
 *   67 AdditionalSubscriptionLimitReached (ContractErrorExt)
 *
 * Codes 1–50 and 54 are `ContractError`; codes 51–53 and 55+ are
 * `ContractErrorExt` because Soroban SDK 30 caps an exported error enum at 50
 * cases. Numbering is one shared catalog: a client generated from one enum
 * will not recognise a code owned by the other, so decode by numeric code.
 * See docs/ERROR-CODES.md for the split and the wire-compatibility notes.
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
  "error(contract, #1)": "errors.contract.alreadyInitialized",
  "error(contract, #2)": "errors.contract.amountMustBePositive",
  "error(contract, #3)": "errors.contract.intervalMustBePositive",
  "error(contract, #4)": "errors.contract.noSubscriptionFound",
  "error(contract, #5)": "errors.contract.subscriptionInactive",
  "error(contract, #6)": "errors.contract.intervalNotElapsed",
  "error(contract, #7)": "errors.contract.notInitialized",
  "error(contract, #8)": "errors.contract.insufficientAllowance",
  "error(contract, #9)": "errors.contract.gracePeriodElapsed",
  "error(contract, #10)": "errors.contract.merchantNotWhitelisted",
  "error(contract, #11)": "errors.contract.selfReferral",
  "error(contract, #12)": "errors.contract.invalidTokenAddress",
  "error(contract, #13)": "errors.contract.invalidFeeBps",
  "error(contract, #14)": "errors.contract.metadataLabelTooLong",
  "error(contract, #15)": "errors.contract.amountExceedsMaximum",
  "error(contract, #16)": "errors.contract.subscriptionNotActive",
  "error(contract, #17)": "errors.contract.subscriptionPaused",
  // Code 18 is ContractPaused (admin pause). It previously carried two different
  // messages; the one below is the single canonical wording and matches the
  // legacy "contract paused" string variants further down.
  "error(contract, #18)": "errors.contract.contractPaused",
  "error(contract, #19)": "errors.contract.intervalTooShort",
  "error(contract, #20)": "errors.contract.batchTooLarge",
  "error(contract, #21)": "errors.contract.zeroBalanceAvailable",
  "error(contract, #22)": "errors.contract.merchantFrozen",
  "error(contract, #23)": "errors.contract.noPendingProposal",
  "error(contract, #24)": "errors.contract.subscriptionAlreadyActive",
  "error(contract, #25)": "errors.contract.dailyLimitExceeded",
  "error(contract, #26)": "errors.contract.invalidFeeCollector",
  "error(contract, #27)": "errors.contract.invalidPauseExpiry",
  "error(contract, #28)": "errors.contract.globalVolumeExceeded",
  "error(contract, #29)": "errors.contract.invalidBatchSize",
  // Code 30 `ContractPausedError` — DEPRECATED alias of ContractPaused (18).
  // Documented, not dropped: a contract deployed before the alias was retired
  // can still emit it, and an unmapped code falls through to the raw panic text.
  // It previously carried two further messages ("Service temporarily
  // unavailable." and the admin-pause text) under different key casings.
  "error(contract, #30)": "errors.contract.contractPaused",
  // Code 31 `Reserved31` — reserved gap in the catalog, never emitted.
  "error(contract, #31)": "errors.contract.reserved31",
  "error(contract, #32)": "errors.contract.invalidRecipient",
  "error(contract, #33)": "errors.contract.invalidVolumeCap",
  "error(contract, #34)": "errors.contract.invalidFeeBounds",
  "error(contract, #35)": "errors.contract.feeOutOfBoundsAtCommit",
  "error(contract, #36)": "errors.contract.arithmeticOverflow",
  // Code 37 — `Reserved37`, a deprecated variant that only holds
  // this slot so it is never reused; never emitted. Kept mapped so a stray 37 cannot reach the
  // user as raw panic text.
  "error(contract, #37)": "errors.contract.reserved37",
  "error(contract, #38)": "errors.contract.refundMerchantMismatch",
  "error(contract, #39)": "errors.contract.refundAmountMustBePositive",
  "error(contract, #40)": "errors.contract.insufficientMerchantBalance",
  "error(contract, #41)": "errors.contract.cannotClearActiveSubscriber",
  "error(contract, #42)": "errors.contract.schemaMigrationRequired",
  "error(contract, #43)": "errors.contract.resumeGraceLapsed",
  "error(contract, #44)": "errors.contract.adminAlreadySet",
  // 45 `NoPendingAdmin` — `accept_admin` called with no staged transfer.
  "error(contract, #45)": "errors.contract.noPendingAdmin",
  "error(contract, #46)": "errors.contract.intervalExceedsMaximum",
  "error(contract, #47)": "errors.contract.freezeReasonTooLong",
  "error(contract, #48)": "errors.contract.trialExtensionExceedsMaximum",
  "error(contract, #49)": "errors.contract.skipCooldownActive",
  "error(contract, #50)": "errors.contract.noLastChargeToRefund",
  // 51 `TrialAlreadyUsed` — a (user, merchant) pair already consumed its one
  // trial (cancel + re-subscribe cannot reset eligibility).
  "error(contract, #51)": "errors.contract.trialAlreadyUsed",
  // 52 `MigrationIncomplete` — `finalize_migration` before every account is migrated.
  "error(contract, #52)": "errors.contract.migrationIncomplete",
  // 53 `InvalidKeeperTipBps` — keeper tip set above the 5000 bps cap.
  "error(contract, #53)": "errors.contract.invalidKeeperTipBps",
  // 54 `InvalidAdminAddress` — admin transfer target is the current admin or this contract.
  "error(contract, #54)": "Choose an admin address different from the current admin and contract.",
  // 55 `InvalidMerchantFeeBps` — merchant fee outside the protocol fee bounds.
  "error(contract, #55)": "Merchant fee must be within the configured protocol fee bounds.",
  // 56 `SubscriptionIdAlreadyInUse` — the supplied subscription ID is taken.
  "error(contract, #56)": "Subscription ID is already in use.",
  // 57 `UnauthorizedAdminAction` — caller is neither admin nor operator.
  "error(contract, #57)": "This action requires the contract admin or operator.",
  // 58 `NonceAlreadyUsed` — replay of an already-consumed nonce.
  "error(contract, #58)": "This nonce has already been used.",
  // 59 `InvalidOperatorAddress` — operator set to the contract address itself.
  "error(contract, #59)": "Operator cannot be the contract address.",
  // 60 `PauseExceedsMaxDuration` — pause longer than the configured maximum.
  "error(contract, #60)": "Pause length exceeds the maximum the admin has configured.",
  // 61 `InvalidEndCondition` — end condition leaves no future charge possible.
  "error(contract, #61)": "Subscription end conditions must allow at least one future charge.",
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
  "error(contract, #54)": "errors.contract.invalidAdminAddress",
  "error(contract, #55)": "errors.contract.invalidMerchantFeeBps",
  "error(contract, #56)": "errors.contract.pauseExceedsMaxDuration",
  "error(contract, #57)": "errors.contract.invalidEndCondition",
  "error(contract, #58)": "errors.contract.nonceAlreadyUsed",
  "error(contract, #59)": "errors.contract.operatorCannotBeContract",
  "error(contract, #60)": "errors.contract.pauseExceedsMaxDuration",
  "error(contract, #61)": "errors.contract.invalidEndCondition",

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
  "#58": "This nonce has already been used.",
  "#51": "You've already used your free trial with this merchant.",
  "#52": "Storage migration is not finished yet; process every account first.",
  "#53": "Keeper tip must be at most 5000 bps (half of the protocol fee).",
  "#54": "Choose an admin address different from the current admin and contract.",
  "#55": "Merchant fee must be within the configured protocol fee bounds.",
  "#56": "Subscription ID is already in use.",
  "#57": "This action requires the contract admin or operator.",
  "#58": "This nonce has already been used.",
  "#59": "Operator cannot be the contract address.",
  "#60": "Pause length exceeds the maximum the admin has configured.",
  "#61": "Subscription end conditions must allow at least one future charge.",
  "#10": "errors.contract.merchantNotWhitelisted",
  "#18": "errors.contract.contractPaused",
  "#21": "errors.contract.zeroBalanceAvailable",
  "#24": "errors.contract.subscriptionAlreadyActive",
  "#30": "errors.contract.contractPaused",

  // ── Legacy string variants ────────────────────────────────────────────────
  // Pre-typed-error panic strings from older deployments, kept for wire
  // compatibility. These are a separate namespace from the numeric codes above
  // and keep their original wording.
  "interval not elapsed yet": "errors.contract.intervalNotElapsed",
  "subscription is not active": "errors.contract.subscriptionInactive",
  "no subscription found": "errors.contract.noSubscriptionFound",
  "already initialized": "errors.contract.alreadyInitialized",
  "amount must be positive": "errors.contract.amountMustBePositive",
  "interval must be positive": "errors.contract.intervalMustBePositive",
  intervalexceedsmaximum: "errors.contract.intervalExceedsMaximum",
  "contract paused": "errors.contract.contractPaused",
  "contractpaused": "errors.contract.contractPaused",
  // Pre-`initialize` admin reads now abort with the typed
  // `error(contract, #7)` (NotInitialized) instead of the old
  // "admin not set" host panic string, so no string key is needed here.
  "merchantnotwhitelisted": "This merchant is not whitelisted. Ask the protocol admin to add them first.",
  "merchant not whitelisted": "This merchant is not whitelisted. Ask the protocol admin to add them first.",
  "zerobalanceavailable": "You have no withdrawable revenue yet.",
  "noncealreadyused": "This nonce has already been used.",
  "nonce already used": "This nonce has already been used.",
  require_auth: "Wallet authorization required. Connect as the contract admin.",
  entryexpired:
    "Your subscription data has been archived by the Stellar network. Use Restore to recover it.",
  archived:
    "Your subscription data has been archived by the Stellar network. Use Restore to recover it.",
  "-32700":
    "Your subscription data has been archived by the Stellar network. Use Restore to recover it.",
  "merchantnotwhitelisted": "errors.contract.merchantNotWhitelisted",
  "merchant not whitelisted": "errors.contract.merchantNotWhitelisted",
  "zerobalanceavailable": "errors.contract.zeroBalanceAvailable",
  require_auth: "errors.contract.requireAuth",
  entryexpired: "errors.contract.entryExpired",
  archived: "errors.contract.entryExpired",
  "-32700": "errors.contract.entryExpired",
};

/**
 * Returns the i18n catalog key for a raw contract error, or `null` when the
 * error is not recognised. Callers render the result with `t(key)`.
 */
export function friendlyErrorKey(raw: string): string | null {
  const normalized = raw.toLowerCase();

  for (const [panic, key] of Object.entries(CONTRACT_ERRORS)) {
    if (normalized.includes(panic)) {
      return key;
    }
  }

  return null;
}

/**
 * Returns the catalog key for a raw contract error, falling back to the raw
 * message itself when the error is not recognised.
 */
export function friendlyError(raw: string): string {
  return friendlyErrorKey(raw) ?? raw;
}

/**
 * Extract a canonical contract error code from a raw RPC/simulation message.
 *
 * Returns the code in `#N` form so it can be matched against both
 * `CONTRACT_ERRORS["error(contract, #N)"]` and the bare-code aliases.
 */
/**
 * Returns the catalog key for a numeric contract error code. Use this when the
 * UI can detect a contract condition before signing, so the client-side wording
 * matches what the contract would report. Render the result with `t(key)`.
 */
export function contractErrorMessage(code: number): string {
  const message = CONTRACT_ERRORS[`error(contract, #${code})`];
  if (message && message.trim().length > 0) return message;
  return `Contract error #${code}.`;
  return CONTRACT_ERRORS[`error(contract, #${code})`] ?? "errors.contract.unknown";
}

export function extractContractErrorCode(raw: string): string | null {
  const contractMatch = raw.match(/error\(\s*contract\s*,\s*#(\d+)\s*\)/i);
  if (contractMatch) return `#${contractMatch[1]}`;

  const bareMatch = raw.match(/#(\d+)\b/);
  if (bareMatch) return `#${bareMatch[1]}`;

  return null;
}
