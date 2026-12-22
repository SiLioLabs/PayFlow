// ─────────────────────────────────────────────────────────────
// Issue #1595: running aggregates for merchant revenue summary
// ─────────────────────────────────────────────────────────────

/// Independently recomputes `(total, count, min, max)` from storage so property
/// checks do not trust the aggregate key.
fn recompute_revenue_summary(
    env: &Env,
    client: &FlowPayClient,
    merchant: &Address,
) -> (i128, i128, i128, i128) {
    let _ = env;
    let history = client.get_merchant_revenue_history(merchant, &u32::MAX);
    let total = client.get_merchant_revenue(merchant);
    if history.is_empty() {
        return (total, 0, 0, 0);
    }
    let mut min_charge = history.get(0).unwrap();
    let mut max_charge = min_charge;
    for i in 1..history.len() {
        let value = history.get(i).unwrap();
        if value < min_charge {
            min_charge = value;
        }
        if value > max_charge {
            max_charge = value;
        }
    }
    (total, history.len() as i128, min_charge, max_charge)
}

/// Property check: after every write, the O(1) summary equals a fresh history
/// recomputation. The sequence places an extreme min and max at the start so
/// trimming past the history cap forces the min/max repair path.
#[test]
fn test_merchant_revenue_summary_aggregates_match_fresh_recomputation() {
    let (env, contract_id, _token_addr, _user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);

    let mut state: u64 = 0x9e37_79b9_7f4a_7c15;
    for i in 0..230u32 {
        state = state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let amount: i128 = match i {
            0 => 1,
            1 => 1_000_000,
            _ => (state % 5_000 + 2) as i128,
        };

        env.as_contract(&contract_id, || {
            merchant_stats::increment_revenue_with_daily(&env, &merchant, amount);
        });

        let summary = client.get_merchant_revenue_summary(&merchant);
        let expected = recompute_revenue_summary(&env, &client, &merchant);
        assert_eq!(summary, expected, "aggregate mismatch at write {i}");
    }
}

/// Legacy merchants with revenue history but no aggregate entry are backfilled
/// lazily on the first summary read and persisted for later O(1) reads.
#[test]
fn test_merchant_revenue_summary_lazy_backfill_for_legacy_merchant() {
    let (env, contract_id, _token_addr, _user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);

    env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .set(&DataKey::MerchantRevenue(merchant.clone()), &100i128);
        let history = soroban_sdk::vec![&env, 10i128, 40i128, 20i128];
        env.storage()
            .persistent()
            .set(&DataKey::MerchantRevenueHistory(merchant.clone()), &history);
        assert!(!env
            .storage()
            .persistent()
            .has(&DataKey::MerchantRevenueAggregate(merchant.clone())));
    });

    assert_eq!(client.get_merchant_revenue_summary(&merchant), (100, 3, 10, 40));

    let aggregate: MerchantRevenueAggregate = env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .get(&DataKey::MerchantRevenueAggregate(merchant.clone()))
            .expect("lazy backfill must persist the aggregate")
    });
    assert_eq!(aggregate.total, 100);
    assert_eq!(aggregate.count, 3);
    assert_eq!(aggregate.min, 10);
    assert_eq!(aggregate.max, 40);
}

/// Once the aggregate exists, the summary reads it without walking history.
#[test]
fn test_merchant_revenue_summary_fast_path_does_not_read_history() {
    let (env, contract_id, _token_addr, _user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);

    env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .set(&DataKey::MerchantRevenue(merchant.clone()), &100i128);
        let history = soroban_sdk::vec![&env, 10i128, 40i128, 20i128];
        env.storage()
            .persistent()
            .set(&DataKey::MerchantRevenueHistory(merchant.clone()), &history);
    });
    assert_eq!(client.get_merchant_revenue_summary(&merchant), (100, 3, 10, 40));

    // Remove the history key. If the summary walked history it would now report
    // an empty window; reading the stored aggregate keeps the result unchanged.
    env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .remove(&DataKey::MerchantRevenueHistory(merchant.clone()));
    });
    assert_eq!(client.get_merchant_revenue_summary(&merchant), (100, 3, 10, 40));
}

/// Clearing history removes the aggregate too; the next summary reports only
/// the all-time total, and a later charge rebuilds the aggregate from the new
/// history window.
#[test]
fn test_merchant_revenue_summary_rebuilds_after_clear_and_reset() {
    let (env, contract_id, _token_addr, _user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);

    env.as_contract(&contract_id, || {
        merchant_stats::increment_revenue_with_daily(&env, &merchant, 10);
        merchant_stats::increment_revenue_with_daily(&env, &merchant, 30);
    });
    assert_eq!(client.get_merchant_revenue_summary(&merchant), (40, 2, 10, 30));

    client.clear_merchant_revenue_history(&merchant);
    assert_eq!(client.get_merchant_revenue_summary(&merchant), (40, 0, 0, 0));

    env.as_contract(&contract_id, || {
        merchant_stats::increment_revenue_with_daily(&env, &merchant, 5);
    });
    assert_eq!(client.get_merchant_revenue_summary(&merchant), (45, 1, 5, 5));

    client.reset_merchant_revenue(&merchant);
    assert_eq!(client.get_merchant_revenue_summary(&merchant), (0, 0, 0, 0));
}
