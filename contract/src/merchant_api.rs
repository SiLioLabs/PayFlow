//! Merchant, whitelist, and merchant-revenue entrypoints for `FlowPay`.

use crate::*;
use soroban_sdk::{contractimpl, token, Address, Env, String, Vec};

#[contractimpl]
impl FlowPay {
    pub fn get_settled_token_revenue(env: Env, merchant: Address, token: Address) -> i128 {
        multi_subscription::settled_revenue(&env, &merchant, &token)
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

    /// Returns whether a merchant is whitelisted.
    pub fn is_merchant_whitelisted(env: Env, merchant: Address) -> bool {
        whitelist::is_whitelisted(&env, &merchant)
    }

    /// Returns a paginated vector of whitelisted merchants.
    pub fn get_whitelist_page(env: Env, offset: u32, limit: u32) -> Vec<Address> {
        whitelist::get_whitelist_page(&env, offset, limit)
    }

    /// Returns the total count of whitelisted merchants.
    pub fn get_whitelist_size(env: Env) -> u32 {
        whitelist::get_whitelist_size(&env)
    }

    /// Returns a page of merchants from the full merchant index, including
    /// merchants with no active subscribers. The slot scan is capped at 50.
    pub fn get_merchant_page(env: Env, offset: u32, limit: u32) -> Vec<Address> {
        merchant_stats::get_merchant_page(&env, offset, limit)
    }

    /// Returns the whitelist and freeze status for a batch of merchant addresses.
    /// Capped at the configurable whitelist batch limit
    /// (`get_max_whitelist_batch_size`, default 50) so the read path and the
    /// admin write paths share one number.
    pub fn get_merchant_statuses(env: Env, merchants: Vec<Address>) -> Vec<(Address, bool, bool)> {
        whitelist::require_batch_within_limit(&env, merchants.len());
        let mut result = Vec::new(&env);
        for merchant in merchants.iter() {
            let whitelisted = whitelist::is_whitelisted(&env, &merchant);
            let frozen = whitelist::is_frozen(&env, &merchant);
            result.push_back((merchant, whitelisted, frozen));
        }
        result
    }

    /// Returns top N merchants ranked by subscriber count in descending order.
    /// `limit` is capped at 20; panics with `ContractError::BatchTooLarge` if exceeded.
    pub fn get_top_merchants_by_subs(env: Env, limit: u32) -> Vec<(Address, u32)> {
        merchant_stats::get_top_merchants_by_subs(&env, limit)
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

    /// Sets a per-call maximum `pay_per_use`/`pay_per_use_to` amount for a
    /// merchant. The caller must be the merchant. Enforced alongside the
    /// existing global `MAX_AMOUNT` cap, not in place of it.
    pub fn set_merchant_max_per_use(env: Env, merchant: Address, max_amount: i128) {
        ensure_contract_not_paused(&env);
        charge_exec::set_merchant_max_per_use(&env, &merchant, max_amount);
    }

    /// Returns the configured merchant per-call maximum, or None when unset.
    pub fn get_merchant_max_per_use(env: Env, merchant: Address) -> Option<i128> {
        charge_exec::get_merchant_max_per_use(&env, &merchant)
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

    /// Sets or replaces the optional on-chain profile for `merchant`.
    ///
    /// `name` is a display name (max 64 bytes). `metadata_hash` is a pointer
    /// to off-chain metadata, for example a URL hash (max 128 bytes).
    ///
    /// # Auth
    ///
    /// Requires authorization from `merchant`. Only the merchant can set its
    /// own profile.
    ///
    /// # Errors
    ///
    /// Panics with `MerchantNameTooLong` or `MerchantMetadataHashTooLong`
    /// when a field exceeds its length cap.
    ///
    /// # Side Effects
    ///
    /// Stores the profile, refreshes its TTL, and emits `merchant_profile_set`.
    pub fn set_merchant_profile(env: Env, merchant: Address, name: String, metadata_hash: String) {
        bump_instance_ttl(&env);
        merchant.require_auth();
        whitelist::set_merchant_profile(&env, &merchant, name, metadata_hash);
    }

    /// Returns the on-chain profile for `merchant`, or `None` if not set.
    pub fn get_merchant_profile(env: Env, merchant: Address) -> Option<MerchantProfile> {
        whitelist::get_merchant_profile(&env, &merchant)
    }

    /// Extends the TTL of a specific merchant daily revenue bucket.
    pub fn bump_merchant_revenue_day(env: Env, merchant: Address, day: u64) {
        merchant_stats::bump_merchant_revenue_day(&env, &merchant, day);
    }

    /// Prunes missing or expired daily revenue buckets safely. Admin only.
    /// Panics with `BatchTooLarge` when `days` exceeds `MAX_PRUNE_REVENUE_DAYS`.
    pub fn prune_merchant_revenue_days(env: Env, merchant: Address, days: Vec<u64>) {
        let removed = days.len();
        merchant_stats::prune_merchant_revenue_days(&env, &merchant, days);
        events::publish_merchant_revenue_pruned(&env, &merchant, removed);
    }

    /// Retrieves a specific daily revenue bucket. Returns 0 if missing.
    pub fn get_merchant_revenue_day(env: Env, merchant: Address, day: u64) -> i128 {
        merchant_stats::get_merchant_revenue_day(&env, &merchant, day)
    }

    /// Returns paginated per-day revenue pairs for a merchant.
    /// Limit is capped at 30. Returns an empty Vec if no history or out of bounds.
    pub fn get_merchant_revenue_day_page(
        env: Env,
        merchant: Address,
        offset: u32,
        limit: u32,
    ) -> Vec<(u64, i128)> {
        merchant_stats::get_merchant_revenue_day_page(&env, &merchant, offset, limit)
    }

    /// Returns whether a merchant is currently frozen.
    pub fn is_merchant_frozen(env: Env, merchant: Address) -> bool {
        whitelist::is_frozen(&env, &merchant)
    }

    // ─────────────────────────────────────────────────────────────
    // Merchant revenue
    // ─────────────────────────────────────────────────────────────

    /// Returns the total amount charged to a merchant's subscribers
    /// (sum of all successful `charge()` and `pay_per_use()` calls).
    pub fn get_merchant_revenue(env: Env, merchant: Address) -> i128 {
        merchant_stats::get_merchant_revenue(&env, &merchant)
    }

    /// Withdraws the accumulated revenue for a merchant and transfers it to them.
    /// Requires merchant auth. Panics if the balance is zero.
    pub fn withdraw_merchant_revenue(env: Env, merchant: Address) {
        ensure_contract_not_paused(&env);
        merchant.require_auth();

        let token_addr = storage::get_token(&env)
            .unwrap_or_else(|| env.panic_with_error(ContractError::NotInitialized));

        let amount = merchant_stats::get_merchant_revenue(&env, &merchant);
        if amount <= 0 {
            env.panic_with_error(ContractError::ZeroBalanceAvailable);
        }

        // Checks-effects-interactions (issue #1434): the revenue reset and the
        // event are committed before the contract -> merchant transfer, so a
        // hostile token can never observe a stale (withdrawable) balance.
        merchant_stats::reset_merchant_revenue(&env, &merchant);
        events::publish_merchant_withdrawal(&env, &merchant, amount);

        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&env.current_contract_address(), &merchant, &amount);
    }

    /// Returns per-charge revenue entries for the merchant (up to `days` most recent,
    /// from a history capped at `MAX_REVENUE_HISTORY` entries). Oldest -> newest.
    /// Returns an empty Vec when no history has been recorded or after clearing.
    pub fn get_merchant_revenue_history(env: Env, merchant: Address, days: u32) -> Vec<i128> {
        merchant_stats::get_merchant_revenue_history(&env, &merchant, days)
    }

    /// Returns aggregate revenue statistics for a merchant: (total, count, min_charge, max_charge).
    /// `total` is all-time; `count`/`min_charge`/`max_charge` cover the retained history
    /// window (at most `MAX_REVENUE_HISTORY` most recent charges).
    pub fn get_merchant_revenue_summary(env: Env, merchant: Address) -> (i128, i128, i128, i128) {
        merchant_stats::get_merchant_revenue_summary(&env, &merchant)
    }

    /// Clears the merchant's revenue history Vec from persistent storage.
    /// Only the contract admin can call this. Idempotent — safe to call when no history exists.
    /// Does not affect the cumulative revenue total.
    pub fn clear_merchant_revenue_history(env: Env, merchant: Address) {
        admin::require_admin(&env);
        merchant_stats::clear_revenue_history(&env, &merchant);
        events::publish_merchant_history_cleared(&env, &merchant);
    }

    /// Returns the number of active subscribers for a given merchant.
    pub fn get_merchant_subscriber_count(env: Env, merchant: Address) -> u64 {
        merchant_stats::get_merchant_subscriber_count(&env, &merchant)
    }

    /// Returns the number of active subscribers for a given merchant (as u32).
    pub fn get_merchant_sub_count(env: Env, merchant: Address) -> u64 {
        Self::get_merchant_subscriber_count(env, merchant)
    }

    /// Returns active subscriber counts for multiple merchants in a single call.
    /// Capped at 50 merchants; panics with `BatchTooLarge` above that.
    /// Returns `(addr, 0)` for merchants with no recorded count.
    /// No auth required.
    pub fn get_merchant_sub_counts(env: Env, merchants: Vec<Address>) -> Vec<(Address, u64)> {
        merchant_stats::get_merchant_sub_counts(&env, &merchants)
    }

    /// Returns a paginated list of subscriber addresses for `merchant` (issue #1399).
    //
    // `offset` is a slot index (not a count). `limit` is capped at 50 (`SUBSCRIBER_PAGE_SIZE`).
    // The result count will match `get_merchant_subscriber_count` when no concurrent
    // subscribes or cancels happen between calls.
    //
    // No auth required.
    pub fn get_merchant_subscribers(
        env: Env,
        merchant: Address,
        offset: u64,
        limit: u32,
    ) -> Vec<Address> {
        merchant_stats::get_merchant_subscribers(&env, &merchant, offset, limit)
    }

    /// Fully clears a merchant's revenue accounting. Only the contract admin can
    /// call this.
    //
    // This is a *full* reset (Issue #1215): it zeroes the cumulative counter,
    // removes every per-day bucket, empties the day-index, and drops the
    // consolidated revenue history, so `get_merchant_revenue`,
    // `get_merchant_revenue_summary`, `get_merchant_revenue_day`,
    // `get_merchant_revenue_day_page`, and `get_merchant_revenue_history` all
    // agree on a cleared post-reset state. See
    // `merchant_stats::reset_merchant_revenue` for the full semantics and how
    // they relate to `prune_merchant_revenue_days`.
    //
    // Note on Merchant Revenue:
    // Merchant revenue in PayFlow is non-custodial. Charges and pay-per-use payments
    // transfer tokens directly from subscriber to merchant via SAC `transfer_from`.
    // The contract never holds merchant revenue funds; `get_merchant_revenue` maintains
    // an on-chain cumulative metric for merchant stats and analytics.
    pub fn reset_merchant_revenue(env: Env, merchant: Address) {
        admin::require_admin(&env);
        merchant_stats::reset_merchant_revenue(&env, &merchant);
        events::publish_merchant_revenue_reset(&env, &merchant);
    }

    /// Returns just the merchant address for a user's subscription, without
    /// decoding the full `Subscription` struct. Lighter-weight than
    /// `get_subscription` for callers that only need to know which merchant
    /// a user subscribes to.
    pub fn get_subscriber_merchant(env: Env, user: Address) -> Option<Address> {
        let sub: Subscription = env
            .storage()
            .persistent()
            .get(&storage::subscription_key(&env, &user))?;
        Some(sub.merchant)
    }
}
