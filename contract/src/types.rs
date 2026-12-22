//! Shared data types for the FlowPay contract (issue #1398).
//!
//! All `#[contracttype]` structs and the `DataKey` storage enum that were
//! previously inlined in `lib.rs` live here. `lib.rs` re-exports everything
//! so the public ABI is unchanged.
//!
//! Adding a new `DataKey` variant: append it at the end of the enum to
//! preserve the established XDR discriminant ordering.

use soroban_sdk::{contracttype, Address, Env, String, Symbol, Vec};

// ─────────────────────────────────────────────────────────────
// Storage keys
// ─────────────────────────────────────────────────────────────

// Internal storage keys only, never passed across the contract boundary.
// Since soroban-sdk 30 the exported spec is determined by reachability from the
// contract boundary (functions, events, errors), so `DataKey` is kept out of it
// without an explicit `export = false`; the on-ledger key encoding is unchanged.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Subscription(Address),
    LastInstanceBumpLedger,
    MigratedToV4(Address),
    MigratedToV4Count,
    SubscriptionById(Address, u64),
    NextSubscriptionId(Address),
    SettledRevenueByToken(Address, Address),
    Token,
    // Admin
    Admin,
    // Grace period
    GracePeriod,
    // Merchant whitelist
    MerchantWhitelist(Address),
    WhitelistEnabled,
    WhitelistIndex(u32),
    WhitelistIndexSize,
    // Reverse lookup of a merchant's whitelist slot, used for O(1) removal
    WhitelistIndexSlot(Address),
    // Merchant freeze: blocks new subscriptions, independent of whitelist status
    MerchantFrozen(Address),
    MerchantFreezeReason(Address),
    // Protocol fee
    FeeCollector,
    FeeBps,
    // Feature: subscription count
    ActiveCount,
    // Feature: merchant revenue stats
    MerchantRevenue(Address),
    // Per-day merchant revenue buckets (keyed by Unix day)
    MerchantRevenueDay(Address, u64),
    // Index of which days have revenue buckets for a merchant
    MerchantRevenueDayIndex(Address),
    // Feature: daily spending limits (temporary storage)
    DailyLimit(Address),
    DailySpent(Address),
    DayStart(Address),
    // Feature: referral tracking
    Referral(Address),
    // Feature: state migration
    SchemaVersion,
    // Feature: subscription metadata labels
    SubscriptionMeta(Address),
    // Feature: charge history
    ChargeHistory(Address),
    // Feature: global volume cap
    GlobalVolumeWindow,
    // Feature: batch size limit override
    MaxBatchSize,
    // Feature: contract pause
    ContractPaused,
    // Feature: minimum subscription interval floor
    MinInterval,
    // Feature: consolidated merchant revenue history (Vec<i128>)
    MerchantRevenueHistory(Address),
    // Feature: subscriber index (append-only log)
    SubscriberIndex(u64),
    SubscriberIndexSize,
    // Reverse lookup of a subscriber's slot, used to prune on cancel
    SubscriberIndexSlot(Address),
    // Tombstone marking a pruned (cancelled) subscriber index slot
    SubscriberIndexRemoved(u64),
    // Feature: per-merchant subscriber count
    MerchantSubCount(Address),
    // Feature: merchant index for governance/ranking
    MerchantIndex(u32),
    MerchantIndexSize,
    MerchantKnown(Address),
    // Pending admin for two-step transfer
    PendingAdmin,
    // Two-step auth for protocol fee
    PendingFee,
    // Per-merchant custom fee recipient (merchant -> destination)
    MerchantFeeRecipient(Address),
    // Two-step auth for grace period
    PendingGracePeriod,
    // Two-step auth for upgrade
    PendingUpgrade,
    // Feature: pause expiry (bounded pause with auto-resume)
    PauseExpiry(Address),
    // Feature: cumulative protocol fees collected across all merchants
    TotalProtocolFees,
    // Feature: configurable global hourly volume cap override
    GlobalVolumeCapOverride,
    // Feature: configurable min/max fee bps bounds
    MinFeeBps,
    MaxFeeBps,
    // Feature: configurable whitelist batch size limit override
    MaxWhitelistBatchSize,
    // Feature: counter for merchants with pending (unwithdrawn) revenue > 0
    PendingMerchantRevCount,
    // Feature: per-user billing extras (last charge snapshot + last skip)
    BillingState(Address),
    // Feature: keeper tip, in bps of the protocol fee paid to a `charge_with_tip` caller
    KeeperTipBps,
    // Feature: paged schema migration. Per-account marker set once `migrate` has
    // processed that account, so re-sending a batch never migrates it twice.
    MigratedAccount(Address),
    // Feature: number of accounts processed by `migrate` in the current upgrade
    MigratedAccountCount,
    // New keys are appended to preserve the established DataKey discriminants.
    Operator,
    MerchantFeeBps(Address),
    ReferralReward(Address, Address),
    ReferralRewardChargeCount(Address),
    ReferralRewardBps,
    ReferralRewardMaxCharges,
    // Feature: admin-configurable maximum pause duration in seconds (0 = unlimited)
    MaxPauseSeconds,
    // Feature: per-merchant subscriber index for O(1) lookup and paginated listing
    MerchantSubIndex(Address, u64),
    MerchantSubIndexSlot(Address, Address),
    MerchantSubIndexSize(Address),
    // Feature: fixed-term subscription end conditions (max_cycles / end_at)
    SubscriptionTerms(Address),
    // Feature: one-trial-per-user-per-merchant tracking (persistent, set at
    // trial grant time so cancel + re-subscribe cannot reset eligibility)
    TrialUsed(Address, Address),
    // Feature: pay_per_use idempotency nonces (temporary storage, bounded TTL)
    PayPerUseNonce(Address, u64),
    // Feature: per-merchant maximum pay_per_use amount
    MerchantMaxPerUse(Address),
    // Feature: per-merchant grace period override and admin bounds (issue #1598)
    MerchantGracePeriod(Address),
    MinMerchantGracePeriod,
    MaxMerchantGracePeriod,
    // Feature: merchant-defined subscription plans (issue #1600)
    Plan(Address, u64),
    SubscriptionPlanRef(Address),
    // Feature: contract-wide minimum recurring and pay_per_use amount
    MinAmount,
    // Contract-wide pause provenance (reason, actor, timestamp); instance storage
    ContractPauseInfo,
    // Ledger sequence at which a `PendingFee` proposal expires; instance storage
    PendingFeeExpiresAt,
    // Optional merchant profile (display name + metadata hash)
    MerchantProfile(Address),
    // Per-subscription options and refund snapshots for non-legacy IDs.
    SubscriptionTermsById(Address, u64),
    SubscriptionMetaById(Address, u64),
    LastChargeById(Address, u64),
    ReferralRewardChargeCountById(Address, u64),
    // Feature: detailed charge-history records (issue #1597)
    ChargeHistoryV2(Address),
    // Optional on-chain merchant profile (issue #1599)
    MerchantProfile(Address),
    // Feature: paged schema migration v4 -> v5 (charge history). Per-account
    // marker and counter, separate from the v4 subscription-id migration so a
    // contract that already holds v4 markers can still migrate to v5.
    MigratedToV5(Address),
    MigratedToV5Count,
    // Feature: running merchant revenue aggregates for O(1) summary reads (issue #1595)
    MerchantRevenueAggregate(Address),
}

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────

pub const SUBSCRIPTION_TTL_LEDGERS: u32 = 6307200; // ~1 year (assuming 5s blocks)

/// TTL for merchant state keys (revenue, per-day buckets, revenue history,
/// subscriber counts, whitelist entries, freeze markers, merchant index):
/// ~90 days at 5 s/ledgers.
///
/// Deliberately shorter than [`SUBSCRIPTION_TTL_LEDGERS`] (~1 year): the
/// subscription that produced the revenue outlives the merchant's analytics
/// keys. The 90-day vs 1-year mismatch is intended — merchant state is a
/// derived, recomputable cache tied to the merchant's lifetime, while the
/// subscription is the source of truth and must persist for the full billing
/// cycle. If this value is ever retuned, every writer below must change with
/// it; it is not a separate runtime knob. See docs/architecture/STORAGE-AND-TTL.md.
pub const MERCHANT_STATE_TTL_LEDGERS: u32 = 1_555_200; // ~90 days (assuming 5s blocks)

pub use crate::caps::{
    MAX_BATCH_PAUSE_SUBSCRIPTIONS, MAX_BATCH_SIZE_CEILING, MAX_MERCHANT_SUB_COUNT_BATCH,
    MAX_SUBSCRIPTIONS_BATCH, MAX_WHITELIST_BATCH_SIZE, REVENUE_DAY_PAGE_SIZE, SUBSCRIBER_PAGE_SIZE,
    TOP_MERCHANTS_PAGE_SIZE,
};

/// The default cap for the admin batch charge/extend entrypoints, sourced from
/// [`crate::caps::DEFAULT_BATCH_SIZE`] so there is exactly one place to change it.
pub use crate::caps::DEFAULT_BATCH_SIZE as MAX_BATCH_SIZE;
pub const GLOBAL_MAX_VOLUME_PER_HOUR: i128 = 50_000_000_000_000; // 50 trillion stroops
pub const HOUR_IN_SECONDS: u64 = 3600;
pub const MAX_AMOUNT: i128 = 100_000_000_000;
pub const MAX_SUBSCRIPTION_AMOUNT: i128 = 100_000_000_000_000;
pub const MAX_MERCHANT_NAME_LEN: u32 = 64;
pub const MAX_MERCHANT_METADATA_HASH_LEN: u32 = 128;
/// Maximum permitted subscription billing interval in seconds (400 years).
///
/// Rationale: `last_charged + interval` and `last_charged + interval + grace_period`
/// are `u64` additions. An interval near `u64::MAX` wraps those expressions,
/// causing every charge call for that subscription to abort. Inside `batch_charge`
/// that abort was historically transaction-wide (a self-inflicted DoS). Even after
/// per-user abort isolation the keeper cannot collect from such a subscription,
/// making it an operational hazard.
///
/// 400 years (≈ 12 623 040 000 s) is far beyond any real billing cycle and keeps
/// all timestamp arithmetic safely within the representable `u64` range for any
/// foreseeable ledger timestamp. Mirrors the `MAX_SUBSCRIPTION_AMOUNT` precedent.
pub const MAX_SUBSCRIPTION_INTERVAL: u64 = 12_623_040_000; // 400 years in seconds
pub const MAX_MERCHANT_NAME_LEN: u32 = 64;
pub const MAX_MERCHANT_METADATA_HASH_LEN: u32 = 128;

// ─────────────────────────────────────────────────────────────
// Contract data types
// ─────────────────────────────────────────────────────────────

/// A recurring subscription record stored per subscriber.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Subscription {
    pub merchant: Address,
    pub amount: i128,
    pub interval: u64,
    pub last_charged: u64,
    pub active: bool,
    pub paused: bool,              // true if paused, false otherwise
    pub token: Address,            // SAC token used for this subscription
    pub referrer: Option<Address>, // optional referral address
    pub label: Symbol,             // user-assigned label for this subscription
    pub trial_duration: u64,       // optional trial duration in seconds
    pub created_at: u64,           // timestamp of subscription creation
}

/// Optional end conditions for a fixed-term subscription (issue #1400).
///
/// Stored under `DataKey::SubscriptionTerms(user)` rather than as fields on
/// [`Subscription`], so subscription records written by earlier contract
/// versions keep decoding without a schema migration. A subscriber with no
/// terms entry has an open-ended subscription.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubscriptionTerms {
    /// Maximum number of scheduled charges. When `charges_made` reaches it, the
    /// charge that got there deactivates the subscription and emits
    /// `subscription_completed`. `None` means no cycle limit.
    pub max_cycles: Option<u32>,
    /// Hard end timestamp (Unix seconds). Charges after it are rejected; a
    /// charge at or after it deactivates the subscription. `None` means no end date.
    pub end_at: Option<u64>,
    /// Scheduled charges collected since these terms were set.
    pub charges_made: u32,
}

/// All optional settings for creating a subscription through
/// `subscribe_with_params`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct SubscribeParams {
    /// Merchant receiving recurring and pay-per-use transfers.
    pub merchant: Address,
    /// Amount transferred per billing period, in stroops.
    pub amount: i128,
    /// Billing cadence in seconds.
    pub interval: u64,
    /// Stellar Asset Contract used for this subscription.
    pub token: Address,
    /// Optional seconds to delay the first scheduled charge.
    pub trial_period: Option<u64>,
    /// Optional referrer stored for the subscriber.
    pub referrer: Option<Address>,
    /// Optional maximum number of scheduled charges.
    pub max_cycles: Option<u32>,
    /// Optional hard end timestamp in Unix seconds.
    pub end_at: Option<u64>,
    /// Optional metadata label, limited to 64 bytes.
    pub label: Option<String>,
}

/// Snapshot of the most recent scheduled charge, used by
/// `refund_last_charge` to reverse the merchant's revenue and the protocol's
/// fee accounting by exactly the amounts booked at charge time.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct LastChargeRecord {
    /// Merchant that received the charge's net leg.
    pub merchant: Address,
    /// SAC token used for that charge (guards a resubscribe under a new token).
    pub token: Address,
    /// Gross amount moved from the subscriber.
    pub amount: i128,
    /// Protocol fee booked for that charge (0 when no fee was configured).
    pub fee: i128,
    /// Amount added to the merchant's revenue for that charge.
    pub net: i128,
    /// Ledger timestamp at which the charge executed.
    pub charged_at: u64,
}

/// Last-charge accounting for a by-ID subscription, including referral rewards
/// so a refund can reverse the fee split and the subscription-scoped reward.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ByIdLastChargeRecord {
    pub charge: LastChargeRecord,
    pub referrer: Option<Address>,
    pub referral_reward: i128,
/// One charge-history entry: the timestamp plus the gross amount charged and
/// the protocol fee booked for that charge. Stored under
/// `DataKey::ChargeHistoryV2` (schema v5). Legacy `Vec<u64>` entries under
/// `DataKey::ChargeHistory` read back with `amount = 0, fee = 0` until migrated.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ChargeRecord {
    pub timestamp: u64,
    pub amount: i128,
    pub fee: i128,
}

/// Optional on-chain merchant profile (issue #1599).
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct MerchantProfile {
    pub name: String,
    pub metadata_hash: String,
}

/// Running aggregate for a merchant's retained revenue history (issue #1595).
///
/// `total` is all-time cumulative revenue; `count`, `min` and `max` cover the
/// retained history window (at most `MAX_REVENUE_HISTORY` entries). Maintained
/// on every revenue write so `get_merchant_revenue_summary` reads one key in
/// constant time. Legacy merchants without this key are backfilled lazily.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MerchantRevenueAggregate {
    pub total: i128,
    pub count: u32,
    pub min: i128,
    pub max: i128,
}

/// One per-subscriber storage key in the rent footprint returned by
/// `get_storage_footprint`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct StorageEntryFootprint {
    /// Short name of the per-user key (e.g. `subscription`, `referral`).
    pub key: Symbol,
    /// Whether the entry currently exists in storage.
    pub present: bool,
    /// Remaining TTL in ledgers. Real value under `cfg(test)` / the
    /// `testutils` feature; always `0` in production because Soroban does not
    /// expose `get_ttl()` on-chain. `0` must not be read as "expired".
    pub ttl_ledgers: u32,
}

/// A merchant-defined subscription plan (issue #1600).
///
/// Stored under `DataKey::Plan(merchant, plan_id)` in persistent storage.
/// Subscribing copies `amount`, `interval`, and `token` into the subscriber's
/// own `Subscription`, so later plan updates never change existing terms.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubscriptionPlan {
    pub merchant: Address,
    pub plan_id: u64,
    pub amount: i128,
    pub interval: u64,
    pub token: Address,
    /// Starts at 1; increments on every `update_plan`.
    pub version: u32,
    /// `true` after `deprecate_plan`. Deprecated plans accept no new
    /// subscribers and cannot be updated.
    pub deprecated: bool,
    pub created_at: u64,
    pub updated_at: u64,
}

/// Which plan version a subscriber's primary subscription came from.
///
/// Stored under `DataKey::SubscriptionPlanRef(user)`. The subscription keeps
/// its own copy of the terms, so this record is informational (for views and
/// indexers) and is not read by the charge path.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanBinding {
    pub merchant: Address,
    pub plan_id: u64,
    pub version: u32,
}

/// Per-subscriber auxiliary billing state, stored under a single key so the
/// `DataKey` enum stays within Soroban's 50-variant XDR limit.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct BillingState {
    /// Most recent scheduled charge, flattened. `last_charge_merchant` is
    /// `Some` exactly when a charge snapshot exists; the other fields are then
    /// meaningful. Flattening avoids `Option<LastChargeRecord>`, which the
    /// contracttype macro cannot encode as a nested struct option.
    pub last_charge_merchant: Option<Address>,
    pub last_charge_token: Option<Address>,
    pub last_charge_amount: i128,
    pub last_charge_fee: i128,
    pub last_charge_net: i128,
    pub last_charge_at: u64,
    /// Timestamp of the last `skip_next_charge` call (cooldown guard).
    pub last_skip_at: Option<u64>,
}

/// Rent-estimation helper result: every per-subscriber key the contract can
/// create, with presence flags and (in test builds) TTLs.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct StorageFootprint {
    pub entries: Vec<StorageEntryFootprint>,
}

/// Optional on-chain merchant profile.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct MerchantProfile {
    pub name: String,
    pub metadata_hash: String,
}

/// Composite health report for a subscriber's subscription.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct SubscriptionHealth {
    pub active: bool,
    pub charge_due: bool,
    pub within_grace: bool,
    pub has_sufficient_allowance: bool,
    pub is_paused: bool,
    pub trial_active: bool,
    pub daily_limit_set: bool,
    /// Remaining charges before the subscription auto-completes. `None` when
    /// `max_cycles` is not set (open-ended subscription). `Some(0)` means the
    /// subscription will deactivate on the next successful charge.
    pub remaining_cycles: Option<u32>,
}

/// Status of the caller's daily spending cap for `pay_per_use`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct DailyLimitStatus {
    pub limit: Option<i128>,
    pub spent: i128,
    pub day_start: Option<u64>,
    pub remaining: Option<i128>,
}

/// Contract-wide health snapshot returned by `contract_health_check`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct HealthReport {
    pub is_healthy: bool,
    pub contract_paused: bool,
    pub token_configured: bool,
    pub admin_configured: bool,
    /// Ledgers since the last committed instance TTL maintenance request.
    /// None until a request is recorded. The host can satisfy a request without extending TTL.
    pub instance_bump_age_ledgers: Option<u32>,
    pub active_subscription_count: u64,
    pub schema_version: u32,
    pub fee_collector_set: bool,
    pub global_volume_utilization_pct: u32,
    /// Number of merchants with unwithdrawn revenue > 0.
    pub pending_merchant_rev_count: u32,
}

/// Current global hourly volume accumulator window.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct GlobalVolumeWindow {
    pub current_window_start: u64,
    pub accumulated_volume: i128,
}

/// Aggregate protocol-wide statistics snapshot.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ProtocolStats {
    pub active_count: u64,
    pub fee_bps: u32,
    pub fee_collector: Option<Address>,
    pub grace_period: u64,
    pub whitelist_enabled: bool,
    pub schema_version: u32,
    pub contract_paused: bool,
}

/// Provenance recorded when the contract is paused (issue #1616).
///
/// Stored in instance storage alongside the `ContractPaused` boolean and used
/// as the `contract_paused` event payload. `reason` is optional and capped at
/// [`crate::caps::MAX_PAUSE_REASON_BYTES`] bytes. The entry is removed on
/// unpause; `get_pause_reason` returns `None` while the contract is unpaused.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContractPauseInfo {
    /// Operator-supplied explanation, or `None` when the caller omitted one.
    pub reason: Option<String>,
    /// Admin (for `pause_contract`) or named actor (for `set_contract_paused_as`).
    pub actor: Address,
    /// Ledger timestamp at which the pause was applied.
    pub paused_at: u64,
}

/// Full configuration snapshot returned by `get_contract_config`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ContractConfig {
    pub fee_bps: u32,
    pub fee_collector: Option<Address>,
    pub grace_period: u64,
    pub min_interval: u64,
    pub min_amount: i128,
    pub max_batch_size: u32,
    pub global_volume_cap: i128,
    pub whitelist_enabled: bool,
    pub paused: bool,
    pub schema_version: u32,
    /// Maximum duration of a pause in seconds. 0 means unlimited (default;
    /// preserves pre-feature behavior). Set via `set_max_pause_seconds`.
    pub max_pause_seconds: u64,
    /// Maximum number of additional subscriptions per user.
    pub max_additional_subscriptions: u32,
    /// Release version of this WASM (`contract/Cargo.toml` `version`), same as `get_version`.
    pub version: String,
}

/// Semver of the build, embedded at compile time from `contract/Cargo.toml`
/// so a deployed WASM can be tied to a release.
pub const CONTRACT_VERSION: &str = env!("CARGO_PKG_VERSION");

// ─────────────────────────────────────────────────────────────
// Env-free helpers used by multiple modules
// ─────────────────────────────────────────────────────────────

/// Returns `true` when `sub` is in a fully cancelled state (not just paused).
///
/// A paused subscription — indefinite (`pause`) or bounded (`pause_until`) —
/// keeps `active == true`; pausing never deactivates a subscription. Since
/// issue #1009 the `paused && !active` combination is a **legacy** state only.
pub fn is_subscription_cancelled(sub: &Subscription) -> bool {
    !sub.active && !sub.paused
}

/// Helper used by `get_storage_footprint` for persistent-key TTL reporting.
/// Production builds always return `0`; test/testutils builds report the real TTL.
#[cfg(any(test, feature = "testutils"))]
pub fn persistent_key_ttl(env: &Env, key: &DataKey) -> u32 {
    use soroban_sdk::testutils::storage::Persistent;
    if env.storage().persistent().has(key) {
        env.storage().persistent().get_ttl(key)
    } else {
        0
    }
}

#[cfg(not(any(test, feature = "testutils")))]
pub fn persistent_key_ttl(_env: &Env, _key: &DataKey) -> u32 {
    0
}
