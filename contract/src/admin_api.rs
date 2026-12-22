use soroban_sdk::{
    contractimpl, Address, BytesN, Env, String, Vec,
};
use crate::errors::ContractError;
use crate::*;

#[contractimpl]
impl FlowPay {
    /// One-time deploy entrypoint: persists the default SAC token and the
    /// contract admin. Admin must authorize this invoke.
    //
    // Deploy scripts (`scripts/deploy-pipeline.ts`, `scripts/testnet-setup.ts`)
    // depend on these invariants:
    // - arity is `initialize(token, admin)`
    // - a second call returns typed `ContractError::AlreadyInitialized` (code 1)
    // - success stores both token and admin, readable via `get_token` / `get_admin`
    pub fn initialize(env: Env, token: Address, admin: Address) {
        bump_instance_ttl(&env);

        if env.storage().instance().has(&DataKey::Token) {
            env.panic_with_error(ContractError::AlreadyInitialized);
        }

        // Authorize and persist admin before writing Token so a missing/invalid
        // admin signature cannot leave a token-only (partial) initialization.
        admin::initialize_admin(&env, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
        // Fresh deployments start at CURRENT_VERSION — no migration needed.
        // Upgraded contracts retain their stored version until `migrate()` is called.
        env.storage()
            .instance()
            .set(&DataKey::SchemaVersion, &migration::CURRENT_VERSION);
    }

    /// Permissionlessly refreshes the shared instance storage TTL.
    //
    // Keeper maintenance transactions can call this permissionless entrypoint
    // and record their ledger for the health probe.
    pub fn bump_instance_ttl(env: Env) {
        bump_instance_ttl(&env);
    }

    pub fn get_max_batch_size(env: Env) -> u32 {
        caps::get_max_batch_size(&env)
    }

    pub fn set_max_batch_size(env: Env, size: u32) {
        admin::require_admin(&env);
        if size == 0 || size > MAX_BATCH_SIZE_CEILING {
            env.panic_with_error(ContractError::InvalidBatchSize);
        }
        let old = batch::get_max_batch_size(&env);
        env.storage().instance().set(&DataKey::MaxBatchSize, &size);
        events::publish_max_batch_size_set(&env, old, size);
    }

    /// Returns the batch cap applied to the admin whitelist batch entrypoints
    /// (`whitelist_batch_add`, `whitelist_batch_remove`, `get_merchant_statuses`).
    //
    // This is a **separate** knob from `get_max_batch_size`, which bounds the
    // charge batches — see the design note in `whitelist.rs`. Defaults to
    // `MAX_WHITELIST_BATCH_SIZE` (50).
    pub fn get_max_whitelist_batch_size(env: Env) -> u32 {
        whitelist::get_max_whitelist_batch_size(&env)
    }

    /// Admin-only: overrides the whitelist batch cap.
    //
    // Panics with `InvalidBatchSize` when `size` is zero or exceeds
    // `MAX_BATCH_SIZE_CEILING` (200), so whitelist batches always stay bounded.
    pub fn set_max_whitelist_batch_size(env: Env, size: u32) {
        admin::require_admin(&env);
        let old = whitelist::get_max_whitelist_batch_size(&env);
        whitelist::set_max_whitelist_batch_size(&env, size);
        events::publish_max_whitelist_batch_size_set(&env, old, size);
    }

    /// Sets the minimum recurring and pay-per-use amount, in token base units.
    /// The floor must be positive and no greater than the pay-per-use maximum.
    pub fn set_min_amount(env: Env, amount: i128) {
        admin::require_admin(&env);
        if amount <= 0 {
            env.panic_with_error(ContractError::AmountMustBePositive);
        }
        if amount > MAX_AMOUNT {
            env.panic_with_error(ContractError::AmountExceedsMaximum);
        }
        min_amount::set_min_amount(&env, amount);
    }

    /// Admin-only: sets the keeper tip as basis points of the protocol fee.
    //
    // Must be at most `MAX_KEEPER_TIP_BPS` (5_000, i.e. at most half of the
    // protocol fee). 0 disables tips; that is the default.
    //
    // # Errors
    //
    // - `InvalidKeeperTipBps` (53) when `bps > MAX_KEEPER_TIP_BPS`.
    // - `NotInitialized` (7) when no admin is set.
    pub fn set_keeper_tip_bps(env: Env, bps: u32) {
        admin::require_admin(&env);
        fee::set_keeper_tip_bps(&env, bps);
    }

    /// Returns the keeper tip in bps of the protocol fee. Defaults to 0 (disabled).
    pub fn get_keeper_tip_bps(env: Env) -> u32 {
        fee::get_keeper_tip_bps(&env)
    }

    /// Proposes a new admin (step 1 of two-step transfer).
    /// The proposed address must call `accept_admin()` to complete the transfer.
    //
    // # Auth
    //
    // Requires authorization from the current admin.
    pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), ContractError> {
        admin::transfer_admin(&env, &new_admin)
    }

    /// Accepts a pending admin transfer (step 2 of two-step transfer).
    /// Emits `admin_transferred` and replaces the active admin.
    //
    // # Auth
    //
    // Requires authorization from the pending (new) admin.
    pub fn accept_admin(env: Env) {
        if let Err(err) = admin::accept_admin(&env) {
            env.panic_with_error(err);
        }
    }

    /// Returns the proposed admin address awaiting `accept_admin()`, or
    /// `None` if there is no pending transfer.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        admin::get_pending_admin(&env)
    }

    /// Returns the current admin address, or `None` if no admin has been set.
    pub fn get_admin(env: Env) -> Option<Address> {
        storage::get_admin_optional(&env)
    }

    /// Returns the default token address set during `initialize()`, or `None` if not initialized.
    pub fn get_token(env: Env) -> Option<Address> {
        storage::get_token(&env)
    }

    pub fn propose_upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        upgrade::propose_upgrade(&env, new_wasm_hash);
    }

    pub fn cancel_pending_upgrade(env: Env) {
        upgrade::cancel_pending_upgrade(&env);
    }

    pub fn commit_upgrade(env: Env) {
        upgrade::commit_upgrade(&env);
    }

    /// Returns the pending WASM hash queued for the two-step upgrade flow,
    /// or `None` if no upgrade has been proposed.
    //
    // # Auth
    //
    // None required — view-only read.
    //
    // # Storage
    //
    // Reads `DataKey::PendingUpgrade` from temporary storage (TTL ~24 h).
    // Returns `None` when the key has expired or was never set.
    pub fn get_pending_upgrade(env: Env) -> Option<BytesN<32>> {
        upgrade::get_pending_upgrade(&env)
    }

    pub fn clear_fee(env: Env) {
        admin::require_admin(&env);
        fee::clear_fee(&env);
        events::publish_fee_cleared(&env);
    }

    pub fn get_fee_collector(env: Env) -> Option<Address> {
        fee::get_fee_collector(&env)
    }

    /// Returns the cumulative protocol fees collected across all merchants,
    /// accumulated from every `charge()` and `pay_per_use()` call.
    pub fn get_total_protocol_fees(env: Env) -> i128 {
        fee::get_total_protocol_fees(&env)
    }

    /// Proposes a new contract-wide grace period for charges.
    /// Only the contract admin can call this.
    pub fn propose_grace_period(env: Env, seconds: u64) {
        bump_instance_ttl(&env);
        grace::propose_grace_period(&env, seconds);
    }

    /// Commits a pending contract-wide grace period proposal.
    /// Only the contract admin can call this.
    pub fn commit_grace_period(env: Env) {
        bump_instance_ttl(&env);
        grace::commit_grace_period(&env);
    }

    /// Returns the current grace period in seconds. Returns 0 if not set.
    pub fn get_grace_period(env: Env) -> u64 {
        grace::get_grace_period(&env)
    }

    /// Sets the minimum allowed subscription interval in seconds.
    /// Only the contract admin can call this.
    //
    // # Errors
    //
    // Panics with `ContractError::IntervalMustBePositive` (code 3) when
    // `seconds` is zero, and with `ContractError::NotInitialized` (code 7)
    // when no admin has been stored yet. The zero case is validated before
    // the admin guard so an unconfigured contract still reports the invalid
    // input rather than the missing admin.
    pub fn set_min_interval(env: Env, seconds: u64) {
        validation::require_positive_interval(&env, seconds);
        admin::require_admin(&env);
        min_interval::set_min_interval(&env, seconds);
    }

    /// Returns the minimum allowed subscription interval in seconds.
    /// Defaults to 3600 (1 hour) when unset.
    pub fn get_min_interval(env: Env) -> u64 {
        min_interval::get_min_interval(&env)
    }

    /// Adds a merchant to the whitelist.
    pub fn add_merchant(env: Env, merchant: Address) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        whitelist::add_merchant(&env, &merchant);
    }

    /// Removes a merchant from the whitelist.
    pub fn remove_merchant(env: Env, merchant: Address) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        whitelist::remove_merchant(&env, &merchant);
    }

    /// Adds multiple merchants to the whitelist in a single call.
    /// Admin-only. Duplicates are idempotent.
    /// Returns the number of merchants **actually added**.
    //
    // Re-adding an already-whitelisted merchant is a no-op: no storage is
    // rewritten, no `merchant_added` event is emitted, and the entry does
    // not count toward the returned value (same event-suppression rule as
    // `freeze` / `unfreeze`, Issue #820). A batch of all-duplicates
    // therefore returns `0`.
    //
    // Capped at the configurable whitelist batch limit
    // (`get_max_whitelist_batch_size`, default 50); panics with
    // `BatchTooLarge` above it.
    pub fn whitelist_batch_add(env: Env, merchants: Vec<Address>) -> u32 {
        admin::require_admin(&env);

        whitelist::require_batch_within_limit(&env, merchants.len());

        let mut added: u32 = 0;
        for merchant in merchants.iter() {
            if whitelist::add_merchant(&env, &merchant) {
                added += 1;
            }
        }

        added
    }

    /// Removes multiple merchants from the whitelist in a single call.
    /// Admin-only. Removing a non-whitelisted merchant is a no-op.
    /// Returns the number of merchants **actually removed**.
    //
    // Removing a merchant that is not currently whitelisted changes no
    // storage, emits no `merchant_removed` event, and does not count toward
    // the returned value (same event-suppression rule as `freeze` /
    // `unfreeze`, Issue #820). A batch of all non-whitelisted entries
    // therefore returns `0`.
    //
    // Capped at the configurable whitelist batch limit
    // (`get_max_whitelist_batch_size`, default 50); panics with
    // `BatchTooLarge` above it.
    pub fn whitelist_batch_remove(env: Env, merchants: Vec<Address>) -> u32 {
        admin::require_admin(&env);

        whitelist::require_batch_within_limit(&env, merchants.len());

        let mut removed: u32 = 0;
        for merchant in merchants.iter() {
            if whitelist::remove_merchant(&env, &merchant) {
                removed += 1;
            }
        }

        removed
    }

    /// Enables or disables the merchant whitelist.
    pub fn set_whitelist_enabled(env: Env, enabled: bool) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        whitelist::set_whitelist_enabled(&env, enabled);
        events::publish_whitelist_enabled(&env, enabled);
    }

    /// Returns whether the merchant whitelist is currently enabled. Defaults to true.
    pub fn get_whitelist_enabled(env: Env) -> bool {
        whitelist::is_whitelist_enabled(&env)
    }

    /// Returns whether the merchant whitelist is currently enabled.
    pub fn is_whitelist_enabled(env: Env) -> bool {
        Self::get_whitelist_enabled(env)
    }

    /// Returns a paginated vector of whitelisted merchants.
    pub fn get_whitelist_page(env: Env, offset: u32, limit: u32) -> Vec<Address> {
        whitelist::get_whitelist_page(&env, offset, limit)
    }

    /// Returns the total count of whitelisted merchants.
    pub fn get_whitelist_size(env: Env) -> u32 {
        whitelist::get_whitelist_size(&env)
    }

    /// Sets a custom fee recipient for a merchant. The caller must be the merchant.
    /// The recipient cannot be the contract address and contract must not be paused.
    pub fn set_merchant_fee_recipient(env: Env, merchant: Address, recipient: Address) {
        ensure_contract_not_paused(&env);
        fee::set_merchant_fee_recipient(&env, &merchant, &recipient);
    }

    /// Admin sets or clears a merchant-specific protocol fee override.
    pub fn set_merchant_fee_bps(env: Env, merchant: Address, bps: Option<u32>) {
        admin::require_admin(&env);
        fee::set_merchant_fee_bps(&env, &merchant, bps);
    }

    pub fn get_merchant_fee_bps(env: Env, merchant: Address) -> Option<u32> {
        fee::get_merchant_fee_bps(&env, &merchant)
    }

    pub fn get_effective_fee_bps(env: Env, merchant: Address) -> u32 {
        fee::effective_fee_bps(&env, &merchant)
    }

    /// Returns the configured merchant fee recipient, or None when unset.
    pub fn get_merchant_fee_recipient(env: Env, merchant: Address) -> Option<Address> {
        fee::get_merchant_fee_recipient(&env, &merchant)
    }

    /// Freezes a merchant, blocking new subscriptions while leaving existing
    /// subscribers' charge and pay_per_use calls unaffected. Independent of
    /// whitelist status — idempotent.
    pub fn freeze_merchant(env: Env, merchant: Address, reason: Option<String>) {
        admin::require_admin(&env);
        whitelist::freeze(&env, &merchant, reason);
    }

    /// Unfreezes a merchant, allowing new subscriptions again. Idempotent.
    pub fn unfreeze_merchant(env: Env, merchant: Address) {
        admin::require_admin(&env);
        whitelist::unfreeze(&env, &merchant);
    }

    /// Returns the reason a merchant was frozen, if any.
    pub fn freeze_merchant_as(env: Env, actor: Address, merchant: Address, reason: Option<String>) {
        admin::require_operator_or_admin(&env, &actor);
        whitelist::freeze(&env, &merchant, reason);
    }

    pub fn unfreeze_merchant_as(env: Env, actor: Address, merchant: Address) {
        if !admin::require_operator_or_admin(&env, &actor) {
            env.panic_with_error(crate::errors::ContractErrorExt::Unauthorized);
        }
        whitelist::unfreeze(&env, &merchant);
    }

    pub fn get_merchant_freeze_reason(env: Env, merchant: Address) -> Option<String> {
        whitelist::get_freeze_reason(&env, &merchant)
    }

    /// Returns whether a merchant is currently frozen.
    pub fn is_merchant_frozen(env: Env, merchant: Address) -> bool {
        whitelist::is_frozen(&env, &merchant)
    }

    /// Returns the current protocol fee settings, or `None` if unset.
    pub fn get_fee(env: Env) -> Option<(Address, u32)> {
        fee::get_fee_collector(&env).map(|collector| (collector, fee::get_fee_bps(&env)))
    }

    /// Proposes new protocol fee collection settings (step 1 of two-step commit).
    /// Stores the proposed `(collector, bps)` in temporary storage and emits
    /// `fee_proposed`. Must be followed by `commit_fee()` to take effect.
    //
    // # Auth
    //
    // Requires authorization from the current admin.
    //
    // # Errors
    //
    // Panics if `bps > 10000` (`InvalidFeeBps`) or if `collector` is the
    // contract's own address (`InvalidFeeCollector`).
    pub fn propose_fee(env: Env, collector: Address, bps: u32) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        fee::propose_fee(&env, collector, bps);
    }

    /// Commits a pending fee proposal (step 2 of two-step commit).
    /// Reads the pending `(collector, bps)` from temporary storage, applies it
    /// to instance storage, removes the pending entry, and emits `fee_committed`.
    //
    // # Auth
    //
    // Requires authorization from the current admin.
    //
    // # Errors
    //
    // Panics with `NoPendingProposal` if no pending fee exists.
    pub fn commit_fee(env: Env) {
        bump_instance_ttl(&env);
        admin::require_admin(&env);
        fee::commit_fee(&env);
    }

    /// Extends the TTL of all subscriber index entries to prevent archival.
    //
    // Iterates `SubscriberIndex(0..size)` and calls `extend_ttl` on each,
    // along with `SubscriberIndexSize`, `SubscriberIndexSlot`, and
    // `SubscriberIndexRemoved` entries. Bumps TTL to `SUBSCRIPTION_TTL_LEDGERS`.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Side Effects
    //
    // Extends the TTL of every persistent subscriber index entry and emits
    // a `subscriber_index_ttl_extended` event with the total count.
    pub fn extend_subscriber_index_ttl(env: Env) {
        admin::require_admin(&env);

        let size = subscription_count::get_subscriber_index_size(&env);

        if size == 0 {
            return;
        }

        // Extend the size counter itself
        env.storage().persistent().extend_ttl(
            &DataKey::SubscriberIndexSize,
            SUBSCRIPTION_TTL_LEDGERS,
            SUBSCRIPTION_TTL_LEDGERS,
        );

        let mut count: u64 = 0;
        let mut i: u64 = 0;
        while i < size {
            let key = DataKey::SubscriberIndex(i);
            env.storage().persistent().extend_ttl(
                &key,
                SUBSCRIPTION_TTL_LEDGERS,
                SUBSCRIPTION_TTL_LEDGERS,
            );
            count += 1;
            i += 1;
        }

        events::publish_subscriber_index_ttl_extended(&env, count);
    }

    /// Extends the TTL of whitelist, freeze, and merchant-index/revenue state
    /// so a long-idle deployment does not silently lose those keys to archival.
    //
    // Bumps the whitelist index, the merchant index, and the per-merchant
    // state discovered through them (whitelist flag, freeze marker/reason,
    // revenue total, subscriber count, known marker, and revenue day buckets
    // plus history) to [`MERCHANT_STATE_TTL_LEDGERS`] (~90 days at 5s
    // ledgers). This is the whitelist/freeze/merchant-index counterpart of
    // `extend_subscriber_index_ttl`; it does not change the TTL value itself.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Side Effects
    //
    // Extends TTL for each key group and emits a `merchant_state_ttl_extended`
    // event with the number of merchants whose state was extended, consistent
    // with `subscriber_index_ttl_extended`.
    pub fn extend_merchant_state_ttl(env: Env) {
        admin::require_admin(&env);

        let mut merchants_extended: u64 = 0;

        // Whitelist group: index container, slots, flags, reverse slots.
        bump_merchant_state_ttl(&env, &DataKey::WhitelistIndexSize);
        let wl_size = whitelist::get_whitelist_size(&env);
        let mut i: u32 = 0;
        while i < wl_size {
            let key = DataKey::WhitelistIndex(i);
            if let Some(merchant) = env.storage().persistent().get::<_, Address>(&key) {
                bump_merchant_state_ttl(&env, &key);
                bump_merchant_state_ttl(&env, &DataKey::MerchantWhitelist(merchant.clone()));
                let slot = DataKey::WhitelistIndexSlot(merchant.clone());
                if env.storage().persistent().has(&slot) {
                    bump_merchant_state_ttl(&env, &slot);
                }
                merchants_extended += 1;
            }
            i += 1;
        }

        // Merchant index + freeze/revenue group.
        bump_merchant_state_ttl(&env, &DataKey::MerchantIndexSize);
        let mi_size = merchant_stats::get_merchant_index_size(&env);
        let mut j: u32 = 0;
        while j < mi_size {
            let key = DataKey::MerchantIndex(j);
            if let Some(merchant) = env.storage().persistent().get::<_, Address>(&key) {
                bump_merchant_state_ttl(&env, &key);
                bump_merchant_state_ttl(&env, &DataKey::MerchantKnown(merchant.clone()));
                bump_merchant_state_ttl(&env, &DataKey::MerchantRevenue(merchant.clone()));
                bump_merchant_state_ttl(&env, &DataKey::MerchantSubCount(merchant.clone()));
                // Index entries/slots are refreshed per subscriber in
                // `storage::extend_subscription_ttl`; only the size lives here.
                bump_merchant_state_ttl(&env, &DataKey::MerchantSubIndexSize(merchant.clone()));
                if env
                    .storage()
                    .persistent()
                    .has(&DataKey::MerchantFrozen(merchant.clone()))
                {
                    bump_merchant_state_ttl(&env, &DataKey::MerchantFrozen(merchant.clone()));
                    bump_merchant_state_ttl(&env, &DataKey::MerchantFreezeReason(merchant.clone()));
                }
                let day_index_key = DataKey::MerchantRevenueDayIndex(merchant.clone());
                if let Some(days) = env
                    .storage()
                    .persistent()
                    .get::<_, Vec<u64>>(&day_index_key)
                {
                    bump_merchant_state_ttl(&env, &day_index_key);
                    for day in days.iter() {
                        bump_merchant_state_ttl(
                            &env,
                            &DataKey::MerchantRevenueDay(merchant.clone(), day),
                        );
                    }
                }
                bump_merchant_state_ttl(&env, &DataKey::MerchantRevenueHistory(merchant.clone()));
                merchants_extended += 1;
            }
            j += 1;
        }

        events::publish_merchant_state_ttl_extended(&env, merchants_extended);
    }

    /// Admin-only repair: tombstones a single stale subscriber index slot.
    //
    // Looks up the occupant of `index`, refuses if that subscriber currently
    // has an active subscription, then marks the slot removed so keepers skip
    // it. This does **not** garbage-collect the rest of the index.
    //
    // # Auth
    //
    // Requires authorization from the contract admin.
    //
    // # Errors
    //
    // Panics with `NoSubscriptionFound` if `index` is out of range, empty, or
    // already tombstoned. Panics with `CannotClearActiveSubscriber` if the
    // occupant still has an active subscription.
    //
    // # Side Effects
    //
    // Writes `SubscriberIndexRemoved(index)`, drops the reverse slot lookup
    // when it points at this index, and emits `subscriber_index_cleared`.
    pub fn clear_subscriber_index_entry(env: Env, index: u64) {
        admin::require_admin(&env);
        let user = subscription_count::clear_subscriber_index_entry(&env, index);
        events::publish_subscriber_index_cleared(&env, &user, index);
    }

    /// Pauses the contract. Only the admin can call this.
    ///
    /// Use [`Self::pause_contract_with_reason`] to record why the pause happened.
    pub fn pause_contract(env: Env) {
        admin::require_admin(&env);
        pause_contract_inner(&env, storage::get_admin(&env), None);
    }

    /// Pauses the contract with an optional reason, capped at
    /// `MAX_PAUSE_REASON_BYTES` bytes. The reason is recorded with the acting
    /// admin and ledger timestamp, returned by `get_pause_reason`, and included
    /// in the `contract_paused` event payload.
    pub fn pause_contract_with_reason(env: Env, reason: Option<String>) {
        admin::require_admin(&env);
        pause_contract_inner(&env, storage::get_admin(&env), reason);
    }

    /// Unpauses the contract. Only the admin can call this.
    ///
    /// Clears the pause reason, actor, and timestamp recorded by the last pause.
    pub fn unpause_contract(env: Env) {
        admin::require_admin(&env);
        unpause_contract_inner(&env);
    }

    /// Pauses or unpauses as the named operator/admin.
    ///
    /// Use [`Self::set_paused_as_with_reason`] to record a reason when pausing.
    pub fn set_contract_paused_as(env: Env, actor: Address, paused: bool) {
        let is_admin = admin::require_operator_or_admin(&env, &actor);
        if !paused && !is_admin {
            env.panic_with_error(crate::errors::ContractErrorExt::Unauthorized);
        }
        if paused {
            pause_contract_inner(&env, actor, None);
        } else {
            unpause_contract_inner(&env);
        }
    }

    /// Pauses or unpauses as the named operator/admin, with an optional reason
    /// used only when `paused` is `true`.
    pub fn set_paused_as_with_reason(
        env: Env,
        actor: Address,
        paused: bool,
        reason: Option<String>,
    ) {
        admin::require_operator_or_admin(&env, &actor);
        if paused {
            pause_contract_inner(&env, actor, reason);
        } else {
            unpause_contract_inner(&env);
        }
    }

    /// Returns the reason supplied for the current contract pause, or `None`
    /// when the contract is unpaused or the pause had no reason.
    ///
    /// No auth required — pause provenance is public operational state.
    pub fn get_pause_reason(env: Env) -> Option<String> {
        storage::get_pause_reason(&env)
    }

    /// Admin assigns or clears the emergency operator role.
    pub fn set_operator(env: Env, operator: Option<Address>) {
        admin::require_admin(&env);
        if operator
            .as_ref()
            .is_some_and(|a| a == &env.current_contract_address())
        {
            env.panic_with_error(crate::errors::ContractErrorExt::InvalidOperatorAddress);
        }
        if let Some(ref address) = operator {
            env.storage().instance().set(&DataKey::Operator, address);
        } else {
            env.storage().instance().remove(&DataKey::Operator);
        }
        events::publish_operator_changed(&env, &operator);
    }

    pub fn get_operator(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::Operator)
    }

    /// Bootstrap-only entrypoint that writes the contract admin when no admin
    /// is configured. This is a narrower alternative to [`Self::initialize`]:
    //
    // - **`initialize(token, admin)`** atomically sets the default token *and*
    //   the admin together. Use this for standard deployments via
    //   `scripts/deploy-pipeline.ts` — it is the canonical full-init path.
    // - **`set_initial_admin(admin)`** sets only the admin slot. It is
    //   intended for partial-recovery or segmented-deploy scenarios where the
    //   token is written separately (or not at all), and admin-only governance
    //   is needed before full initialization.
    //
    // In both cases the proposed admin must sign the call via
    // `require_auth()`, and a second call on an already-configured contract
    // fails with a typed `ContractError::AdminAlreadySet` (code 42) so
    // deploy scripts can detect the condition without string-parsing panics.
    pub fn set_initial_admin(env: Env, admin: Address) {
        admin.require_auth();
        if env.storage().instance().has(&DataKey::Admin) {
            env.panic_with_error(ContractError::AdminAlreadySet);
        }
        storage::set_admin(&env, &admin);
    }

    /// Returns the currently effective global hourly volume cap (stroops).
    /// Falls back to the compile-time `GLOBAL_MAX_VOLUME_PER_HOUR` default
    /// when no operator override has been configured.
    pub fn get_global_volume_cap(env: Env) -> i128 {
        effective_global_volume_cap(&env)
    }

    /// Returns the current global volume window as `(accumulated_volume, window_start_timestamp)`.
    /// Returns `(0, 0)` if no window has been started yet.
    /// No auth required.
    pub fn get_global_volume_window(env: Env) -> (i128, u64) {
        let window: Option<GlobalVolumeWindow> =
            env.storage().instance().get(&DataKey::GlobalVolumeWindow);
        match window {
            Some(w) => (w.accumulated_volume, w.current_window_start),
            None => (0, 0),
        }
    }

    /// Admin-only: overrides the global hourly volume cap without requiring
    /// a contract upgrade. `new_cap` must be strictly positive.
    pub fn set_global_volume_cap(env: Env, new_cap: i128) {
        admin::require_admin(&env);
        if new_cap <= 0 {
            env.panic_with_error(ContractError::InvalidVolumeCap);
        }
        let old_cap: i128 = effective_global_volume_cap(&env);
        env.storage()
            .instance()
            .set(&DataKey::GlobalVolumeCapOverride, &new_cap);
        events::publish_global_volume_cap_set(&env, old_cap, new_cap);
    }

    /// Returns the admin-configured maximum pause duration in seconds.
    /// Returns `0` when no limit has been set, which preserves backward-
    /// compatible behavior (indefinite pauses are allowed).
    pub fn get_max_pause_seconds(env: Env) -> u64 {
        get_max_pause_seconds(&env)
    }

    /// Admin-only: sets the maximum permitted pause duration in seconds.
    //
    // When `max_seconds` is `0`, the cap is removed and indefinite pauses
    // are allowed again (backward-compatible default). A positive value
    // causes `pause` to cap its expiry at `now + max_seconds` and
    // `pause_until` to reject calls where `expiry - now > max_seconds`.
    //
    // This setting does not retroactively shorten existing pauses.
    pub fn set_max_pause_seconds(env: Env, max_seconds: u64) {
        admin::require_admin(&env);
        let old = get_max_pause_seconds(&env);
        env.storage()
            .instance()
            .set(&DataKey::MaxPauseSeconds, &max_seconds);
        events::publish_max_pause_seconds_set(&env, old, max_seconds);
    }

    /// Admin-only: configures the allowed [min_bps, max_bps] range for
    /// future fee proposals, guarding against accidental fee misconfiguration
    /// (e.g. an operator typo setting bps close to 10000).
    pub fn set_fee_bounds(env: Env, min_bps: u32, max_bps: u32) {
        admin::require_admin(&env);
        if min_bps > max_bps || max_bps > 10_000 {
            env.panic_with_error(ContractError::InvalidFeeBounds);
        }
        env.storage().instance().set(&DataKey::MinFeeBps, &min_bps);
        env.storage().instance().set(&DataKey::MaxFeeBps, &max_bps);
        events::publish_fee_bounds_set(&env, min_bps, max_bps);
    }

    /// Returns the configured (min_bps, max_bps) fee bounds, defaulting to
    /// (0, 10000) when governance has not configured explicit bounds.
    pub fn get_fee_bounds(env: Env) -> (u32, u32) {
        let min_bps = env
            .storage()
            .instance()
            .get(&DataKey::MinFeeBps)
            .unwrap_or(0u32);
        let max_bps = env
            .storage()
            .instance()
            .get(&DataKey::MaxFeeBps)
            .unwrap_or(10_000u32);
        (min_bps, max_bps)
    }
}
