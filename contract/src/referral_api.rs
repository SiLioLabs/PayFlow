//! Referral entrypoints for `FlowPay`.

use crate::*;
use soroban_sdk::{contractimpl, Address, Env};

#[contractimpl]
impl FlowPay {
    // ─────────────────────────────────────────────
    // Referral tracking
    // ─────────────────────────────────────────────────────────────

    /// Returns the referrer address for a given subscriber, or `None`.
    pub fn get_referral(env: Env, user: Address) -> Option<Address> {
        Self::get_referrer(env, user)
    }

    /// Returns the referrer address for a given subscriber, or `None`.
    pub fn get_referrer(env: Env, user: Address) -> Option<Address> {
        referral::get_referrer(&env, &user)
    }

    /// Admin policy: share of protocol fee paid as referral credit and eligible charge count.
    pub fn set_referral_reward_policy(env: Env, bps: u32, max_charges: u32) {
        admin::require_admin(&env);
        if bps > referral::MAX_REFERRAL_REWARD_BPS || max_charges == 0 {
            env.panic_with_error(crate::errors::ContractErrorExt::InvalidMerchantFeeBps);
        }
        env.storage()
            .instance()
            .set(&DataKey::ReferralRewardBps, &bps);
        env.storage()
            .instance()
            .set(&DataKey::ReferralRewardMaxCharges, &max_charges);
        events::publish_referral_reward_policy(&env, bps, max_charges);
    }

    pub fn get_referral_reward_balance(env: Env, token: Address, referrer: Address) -> i128 {
        referral::get_reward_balance(&env, &token, &referrer)
    }

    /// Withdraws accrued referral rewards for the supplied SAC token.
    pub fn withdraw_referral_rewards(env: Env, token: Address, referrer: Address) -> i128 {
        referral::withdraw_reward(&env, &token, &referrer)
    }
}
