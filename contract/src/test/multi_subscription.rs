#[test]
fn test_additional_subscriptions_charge_and_cancel_independently() {
    let (env, contract_id, primary_token, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let second_token = setup_second_token(&env, &contract_id, &user);
    let second_merchant = Address::generate(&env);
    let amount = 1_000_000;
    let interval = 86_400;
    client.subscribe(
        &user,
        &merchant,
        &amount,
        &interval,
        &primary_token,
        &None,
        &None,
    );
    let first =
        client.subscribe_additional(&user, &merchant, &amount, &interval, &primary_token, &None);
    let second = client.subscribe_additional(
        &user,
        &second_merchant,
        &amount,
        &interval,
        &second_token,
        &None,
    );
    assert_eq!(client.get_subscriber_count(), 1);
    assert_eq!((first, second), (1, 2));
    assert_eq!(
        client.get_subscription_ids(&user, &0, &2),
        Vec::from_array(&env, [0, 1])
    );
    assert_eq!(
        client.get_subscription_ids(&user, &2, &50),
        Vec::from_array(&env, [2])
    );
    assert_eq!(
        client.get_subscription_by_id(&user, &0),
        client.get_subscription(&user)
    );
    assert_eq!(
        client.get_subscription_by_id(&user, &second).unwrap().token,
        second_token
    );

    let next = client.next_charge_at_by_id(&user, &second).unwrap();
    env.ledger().set_timestamp(next);
    client.charge_subscription(&user, &second);
    assert_eq!(
        client.next_charge_at_by_id(&user, &second),
        Some(next + interval)
    );
    assert_eq!(client.next_charge_at_by_id(&user, &first), Some(next));
    client.pay_per_use_subscription(&user, &second, &amount);
    assert_eq!(
        TokenClient::new(&env, &second_token).balance(&second_merchant),
        2 * amount
    );
    assert_eq!(
        client.get_settled_token_revenue(&second_merchant, &second_token),
        2 * amount
    );
    assert_eq!(client.get_merchant_revenue(&second_merchant), 0);

    client.cancel_subscription(&user, &first);
    assert_eq!(client.next_charge_at_by_id(&user, &first), None);
    assert!(
        client
            .get_subscription_by_id(&user, &second)
            .unwrap()
            .active
    );
    assert!(client.get_subscription(&user).unwrap().active);
    assert!(client.try_charge_subscription(&user, &first).is_err());

    env.ledger().set_timestamp(next + interval);
    client.charge_subscription(&user, &second);
    assert_eq!(
        TokenClient::new(&env, &second_token).balance(&second_merchant),
        3 * amount
    );
}

#[test]
fn test_additional_subscription_cap_enforced_and_cancelled_records_still_count() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let cap = crate::caps::MAX_ADDITIONAL_SUBSCRIPTIONS_PER_USER;

    for expected in 1..=u64::from(cap) {
        let id = client.subscribe_additional(
            &user,
            &merchant,
            &1_000_000,
            &86_400,
            &token_addr,
            &None,
        );
        assert_eq!(id, expected);
    }

    assert!(matches!(
        client.try_subscribe_additional(&user, &merchant, &1_000_000, &86_400, &token_addr, &None),
        Err(Ok(error)) if error == crate::errors::ContractErrorExt::AdditionalSubscriptionLimitReached.into()
    ));

    // Cancelling a record leaves its storage slot and ID allocated, so it still
    // counts toward the cap and cannot be used to bypass the limit.
    client.cancel_subscription(&user, &1);
    assert!(matches!(
        client.try_subscribe_additional(&user, &merchant, &1_000_000, &86_400, &token_addr, &None),
        Err(Ok(error)) if error == crate::errors::ContractErrorExt::AdditionalSubscriptionLimitReached.into()
    ));

    // The cap is per user, and the config exposes the same value.
    let other = setup_funded_user(&env, &contract_id, &token_addr);
    assert_eq!(
        client.subscribe_additional(&other, &merchant, &1_000_000, &86_400, &token_addr, &None),
        1
    );
    assert_eq!(
        client.get_contract_config().max_additional_subscriptions,
        cap
    );
}

#[test]
fn test_by_id_reads_cover_simulation_health_allowance_and_footprint() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let second_merchant = Address::generate(&env);

    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &3_600,
        &token_addr,
        &None,
        &None,
    );
    let first = client.subscribe_additional(
        &user,
        &merchant,
        &2_000_000,
        &7_200,
        &token_addr,
        &None,
    );
    let second = client.subscribe_additional(
        &user,
        &second_merchant,
        &3_000_000,
        &10_800,
        &token_addr,
        &None,
    );

    // ID zero mirrors the legacy reads.
    assert_eq!(
        client.simulate_charge_by_id(&user, &0),
        client.simulate_charge(&user)
    );
    assert_eq!(
        client.get_required_allowance_by_id(&user, &0, &3),
        client.get_required_allowance(&user, &3)
    );
    assert_eq!(
        client.get_subscription_health_by_id(&user, &0),
        client.get_subscription_health(&user)
    );

    // Each additional subscription uses its own amount, interval and token key.
    assert_eq!(
        client.get_required_allowance_by_id(&user, &first, &3),
        6_000_000
    );
    assert_eq!(
        client.get_required_allowance_by_id(&user, &second, &2),
        6_000_000
    );
    assert_eq!(client.get_required_allowance_by_id(&user, &999, &3), 0);
    assert_eq!(
        client.simulate_charge_by_id(&user, &first),
        ChargeSimResult::NotDue
    );
    let health = client.get_subscription_health_by_id(&user, &first);
    assert!(health.active);
    assert!(!health.charge_due);
    assert!(!health.is_paused);
    assert!(health.has_sufficient_allowance);
    assert_eq!(health.remaining_cycles, None);

    // At t=7200 the first additional subscription is due, the second is not.
    env.ledger().with_mut(|l| l.timestamp = 7_200);
    assert_eq!(
        client.simulate_charge_by_id(&user, &first),
        ChargeSimResult::WouldSucceed
    );
    assert_eq!(
        client.simulate_charge_by_id(&user, &second),
        ChargeSimResult::NotDue
    );
    assert!(client.get_subscription_health_by_id(&user, &first).charge_due);
    assert!(client
        .get_subscription_health_by_id(&user, &first)
        .within_grace);
    assert!(!client
        .get_subscription_health_by_id(&user, &second)
        .charge_due);

    // Cancelled and missing IDs report inactive, not the legacy slot's state.
    client.cancel_subscription(&user, &first);
    assert_eq!(
        client.simulate_charge_by_id(&user, &first),
        ChargeSimResult::Inactive
    );
    assert!(!client.get_subscription_health_by_id(&user, &first).active);
    assert_eq!(
        client.simulate_charge_by_id(&user, &999),
        ChargeSimResult::Inactive
    );
    assert!(!client.get_subscription_health_by_id(&user, &999).active);

    // The footprint's subscription slot follows the requested ID.
    let present = client.get_storage_footprint_by_id(&user, &second);
    let subscription_entry = present
        .entries
        .iter()
        .find(|e| e.key == soroban_sdk::Symbol::new(&env, "subscription"))
        .unwrap();
    assert!(subscription_entry.present);

    let missing = client.get_storage_footprint_by_id(&user, &999);
    let missing_entry = missing
        .entries
        .iter()
        .find(|e| e.key == soroban_sdk::Symbol::new(&env, "subscription"))
        .unwrap();
    assert!(!missing_entry.present);
}

#[test]
fn test_batch_charge_subscriptions_reports_per_item_results_and_skips_event() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let keeper = Address::generate(&env);

    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &3_600,
        &token_addr,
        &None,
        &None,
    );
    let due_one = client.subscribe_additional(
        &user, &merchant, &2_000_000, &3_600, &token_addr, &None,
    );
    let not_due = client.subscribe_additional(
        &user, &merchant, &2_000_000, &86_400, &token_addr, &None,
    );
    let cancelled = client.subscribe_additional(
        &user, &merchant, &3_000_000, &3_600, &token_addr, &None,
    );
    client.cancel_subscription(&user, &cancelled);

    env.ledger().with_mut(|l| l.timestamp = 3_600);

    let items = Vec::from_array(
        &env,
        [
            (user.clone(), 0u64),
            (user.clone(), due_one),
            (user.clone(), not_due),
            (user.clone(), cancelled),
            (user.clone(), 999u64),
        ],
    );
    let results = client.batch_charge_subscriptions(&keeper, &items);

    assert_eq!(
        results,
        Vec::from_array(
            &env,
            [
                ChargeResult::Charged,
                ChargeResult::Charged,
                ChargeResult::Skipped,
                ChargeResult::Inactive,
                ChargeResult::NoSubscription,
            ]
        )
    );
    // The skip summary event has the same shape and counters as batch_charge's.
    let summary = find_batch_charge_skips(&env).expect("expected a batch_charge_skips event");
    assert_eq!(summary.total, 5);
    assert_eq!(summary.charged, 2);
    assert_eq!(summary.not_due, 1);
    assert_eq!(summary.inactive, 1);
    assert_eq!(summary.no_subscription, 1);

    assert_eq!(
        client.get_settled_token_revenue(&merchant, &token_addr),
        2_000_000
    );
}

#[test]
fn test_batch_charge_subscriptions_enforces_batch_cap() {
    let (env, contract_id, _token_addr, user, _merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let keeper = Address::generate(&env);
    let mut items = Vec::new(&env);
    for _ in 0..51 {
        items.push_back((user.clone(), 0u64));
    }
    assert!(matches!(
        client.try_batch_charge_subscriptions(&keeper, &items),
        Err(Ok(error)) if error == ContractError::BatchTooLarge.into()
    ));
}

#[test]
fn test_get_next_charge_batch_by_id_discovers_due_additional_items() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);

    client.subscribe(
        &user, &merchant, &1_000_000, &3_600, &token_addr, &None, &None,
    );
    let first = client.subscribe_additional(
        &user, &merchant, &1_000_000, &3_600, &token_addr, &None,
    );
    let second = client.subscribe_additional(
        &user, &merchant, &1_000_000, &7_200, &token_addr, &None,
    );
    let cancelled = client.subscribe_additional(
        &user, &merchant, &1_000_000, &3_600, &token_addr, &None,
    );
    client.cancel_subscription(&user, &cancelled);

    env.ledger().with_mut(|l| l.timestamp = 7_200);
    let due = client.get_next_charge_batch_by_id(&0, &50, &None);
    assert_eq!(
        due,
        Vec::from_array(&env, [(user.clone(), first), (user.clone(), second)])
    );
    assert!(client
        .get_next_charge_batch_by_id(&0, &0, &None)
        .is_empty());
    assert!(matches!(
        client.try_get_next_charge_batch_by_id(&0, &51, &None),
        Err(Ok(error)) if error == ContractError::BatchTooLarge.into()
    ));
}

#[test]
fn test_additional_subscription_ids_are_scoped_and_require_owner_auth() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let other = setup_funded_user(&env, &contract_id, &token_addr);
    let id = client.subscribe_additional(&user, &merchant, &1_000_000, &86_400, &token_addr, &None);
    assert_eq!(client.get_subscription_by_id(&other, &id), None);
    assert!(matches!(
        client.try_cancel_subscription(&other, &id),
        Err(Ok(error)) if error == ContractError::NoSubscriptionFound.into()
    ));
    assert!(matches!(
        client.try_charge_subscription(&user, &u64::MAX),
        Err(Ok(error)) if error == ContractError::NoSubscriptionFound.into()
    ));

    env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .set(&DataKey::NextSubscriptionId(user.clone()), &id);
    });
    assert!(matches!(
        client.try_subscribe_additional(&user, &merchant, &1_000_000, &86_400, &token_addr, &None),
        Err(Ok(error)) if error == crate::errors::ContractErrorExt::SubscriptionIdAlreadyExists.into()
    ));

    env.mock_auths(&[]);
    assert!(client.try_cancel_subscription(&user, &id).is_err());
    assert!(client
        .try_pay_per_use_subscription(&user, &id, &1_000_000)
        .is_err());
    assert!(client.get_subscription_by_id(&user, &id).unwrap().active);
}

#[test]
fn test_additional_only_user_is_in_subscriber_index_for_keeper_discovery() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);

    client.subscribe_additional(&user, &merchant, &1_000_000, &86_400, &token_addr, &None);

    assert_eq!(client.get_subscriber_count(), 1);
    assert_eq!(
        client.get_subscriber_page(&0, &50),
        Vec::from_array(&env, [user])
    );
}

#[test]
fn test_migration_moves_v3_subscription_to_primary_id_once() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.initialize(&token_addr, &admin);
    client.set_whitelist_enabled(&false);
    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );
    let original = client.get_subscription(&user).unwrap();
    env.as_contract(&contract_id, || {
        let persistent = env.storage().persistent();
        persistent.remove(&DataKey::SubscriptionById(user.clone(), 0));
        persistent.set(&DataKey::Subscription(user.clone()), &original);
        persistent.set(&DataKey::MigratedAccount(user.clone()), &true);
        env.storage().instance().set(&DataKey::SchemaVersion, &3u32);
    });
    assert_eq!(
        client.get_subscription_by_id(&user, &0),
        Some(original.clone())
    );
    let users = Vec::from_array(&env, [user.clone(), user.clone()]);
    let primary = DataKey::SubscriptionById(user.clone(), 0);
    env.as_contract(&contract_id, || {
        env.storage().persistent().set(&primary, &original);
    });
    assert!(matches!(
        client.try_migrate(&users),
        Err(Ok(error)) if error == crate::errors::ContractErrorExt::SubscriptionIdAlreadyExists.into()
    ));
    assert_eq!(client.get_migration_progress().migrated_accounts, 0);
    assert_eq!(client.get_subscription(&user), Some(original.clone()));
    env.as_contract(&contract_id, || env.storage().persistent().remove(&primary));

    client.migrate(&users);
    client.migrate(&users);
    assert_eq!(client.get_migration_progress().migrated_accounts, 1);
    assert_eq!(client.get_subscription(&user), Some(original));
    env.as_contract(&contract_id, || {
        assert!(!env
            .storage()
            .persistent()
            .has(&DataKey::Subscription(user.clone())));
        assert!(env
            .storage()
            .persistent()
            .has(&DataKey::SubscriptionById(user.clone(), 0)));
    });
    client.finalize_migration(&1);
    assert_eq!(client.get_schema_version(), crate::migration::CURRENT_VERSION);
    assert_eq!(
        client.subscribe_additional(&user, &merchant, &1_000_000, &86_400, &token_addr, &None),
        1,
    );
}

#[test]
fn test_additional_subscription_accepts_all_subscribe_options() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    client.set_min_interval(&60);
    let referrer = Address::generate(&env);
    let now = env.ledger().timestamp();
    let params = SubscribeParams {
        merchant: merchant.clone(),
        amount: 1_000_000,
        interval: 60,
        token: token_addr,
        trial_period: Some(30),
        referrer: Some(referrer.clone()),
        max_cycles: Some(2),
        end_at: Some(now + 1_000),
        label: Some(String::from_str(&env, "Team plan")),
    };

    let id = client.subscribe_additional_with_params(&user, &params);
    let created = client.get_subscription_by_id(&user, &id).unwrap();
    assert_eq!(created.referrer, Some(referrer));
    assert_eq!(created.last_charged, now + 30);
    assert_eq!(
        client.get_subscription_terms_by_id(&user, &id),
        Some(SubscriptionTerms {
            max_cycles: Some(2),
            end_at: Some(now + 1_000),
            charges_made: 0,
        })
    );
    assert_eq!(
        client.get_subscription_metadata_by_id(&user, &id),
        Some(String::from_str(&env, "Team plan"))
    );

    let first_due = client.next_charge_at_by_id(&user, &id).unwrap();
    env.ledger().set_timestamp(first_due);
    client.charge_subscription(&user, &id);
    assert!(client.get_subscription_by_id(&user, &id).unwrap().active);
    assert_eq!(
        client.get_subscription_terms_by_id(&user, &id).unwrap().charges_made,
        1
    );

    env.ledger().set_timestamp(first_due + 60);
    client.charge_subscription(&user, &id);
    assert!(!client.get_subscription_by_id(&user, &id).unwrap().active);
    assert_eq!(
        client.get_subscription_terms_by_id(&user, &id).unwrap().charges_made,
        2
    );
}

#[test]
fn test_additional_subscription_end_at_deactivates_after_due_charge() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    client.set_min_interval(&60);
    let now = env.ledger().timestamp();
    let id = client.subscribe_additional_with_params(
        &user,
        &SubscribeParams {
            merchant,
            amount: 1_000_000,
            interval: 60,
            token: token_addr,
            trial_period: None,
            referrer: None,
            max_cycles: None,
            end_at: Some(now + 60),
            label: None,
        },
    );

    env.ledger().set_timestamp(now + 60);
    client.charge_subscription(&user, &id);

    let completed = client.get_subscription_by_id(&user, &id).unwrap();
    assert!(!completed.active);
    assert_eq!(completed.last_charged, now + 60);
    assert_eq!(
        client.get_subscription_terms_by_id(&user, &id).unwrap().charges_made,
        1
    );
}

#[test]
fn test_by_id_refund_reverses_only_its_charge_and_referral_accounting() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    client.set_min_interval(&60);
    let fee_collector = Address::generate(&env);
    let referrer = Address::generate(&env);
    env.as_contract(&contract_id, || {
        env.storage().instance().set(&DataKey::FeeCollector, &fee_collector);
        env.storage().instance().set(&DataKey::FeeBps, &1_000u32);
        env.storage()
            .instance()
            .set(&DataKey::ReferralRewardBps, &1_000u32);
    });
    let amount = 1_000_000i128;
    let params = SubscribeParams {
        merchant: merchant.clone(),
        amount,
        interval: 60,
        token: token_addr.clone(),
        trial_period: None,
        referrer: Some(referrer.clone()),
        max_cycles: None,
        end_at: None,
        label: None,
    };
    let first = client.subscribe_additional_with_params(&user, &params);
    let second = client.subscribe_additional_with_params(
        &user,
        &SubscribeParams {
            referrer: None,
            ..params
        },
    );
    let due = client.next_charge_at_by_id(&user, &first).unwrap();
    env.ledger().set_timestamp(due);
    client.charge_subscription(&user, &first);
    client.charge_subscription(&user, &second);

    assert_eq!(client.get_total_protocol_fees(), 200_000);
    assert_eq!(
        env.as_contract(&contract_id, || env
            .storage()
            .persistent()
            .get::<_, i128>(&DataKey::ReferralReward(token_addr.clone(), referrer.clone()))
            .unwrap_or(0)),
        10_000
    );
    assert_eq!(
        client.get_settled_token_revenue(&merchant, &token_addr),
        1_800_000
    );

    client.refund_last_charge_by_id(&user, &merchant, &first);
    assert_eq!(client.get_total_protocol_fees(), 100_000);
    assert_eq!(
        env.as_contract(&contract_id, || env
            .storage()
            .persistent()
            .get::<_, i128>(&DataKey::ReferralReward(token_addr.clone(), referrer.clone()))
            .unwrap_or(0)),
        0
    );
    assert_eq!(
        client.get_settled_token_revenue(&merchant, &token_addr),
        900_000
    );
    assert!(client.get_subscription_by_id(&user, &second).unwrap().active);
    assert!(matches!(
        client.try_refund_last_charge_by_id(&user, &merchant, &first),
        Err(Ok(error)) if error == ContractError::NoLastChargeToRefund.into()
    ));
}

#[test]
fn test_prorated_refund_cancels_only_the_selected_subscription_id() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    client.set_min_interval(&60);
    let amount = 1_000_000i128;
    let first = client.subscribe_additional(
        &user,
        &merchant,
        &amount,
        &60,
        &token_addr,
        &None,
    );
    let second = client.subscribe_additional(
        &user,
        &merchant,
        &amount,
        &60,
        &token_addr,
        &None,
    );
    let due = client.next_charge_at_by_id(&user, &first).unwrap();
    env.ledger().set_timestamp(due);
    client.charge_subscription(&user, &first);
    client.charge_subscription(&user, &second);

    env.ledger().set_timestamp(due + 30);
    client.cancel_and_refund_prorated_by_id(&user, &merchant, &first);

    assert!(!client.get_subscription_by_id(&user, &first).unwrap().active);
    assert!(client.get_subscription_by_id(&user, &second).unwrap().active);
    assert_eq!(
        TokenClient::new(&env, &token_addr).balance(&merchant),
        1_500_000
    );
}

// ─────────────────────────────────────────────────────────────
// ID-aware subscription amount and interval setters
// ─────────────────────────────────────────────────────────────

/// Asserts the most recent event is `topic` and carries `(user, id)` topics,
/// returning its `Map`-format data payload.
fn assert_id_event(env: &Env, topic: &str, user: &Address, id: u64) -> soroban_sdk::Val {
    let events = contract_events(env);
    let (_, topics, data) = events.get(events.len() - 1).unwrap();
    let topic_symbol: Symbol = topics.get(0).unwrap().try_into_val(env).unwrap();
    let topic_user: Address = topics.get(1).unwrap().try_into_val(env).unwrap();
    let topic_id: u64 = topics.get(2).unwrap().try_into_val(env).unwrap();

    assert_eq!(topic_symbol, Symbol::new(env, topic));
    assert_eq!(topic_user, user.clone());
    assert_eq!(topic_id, id);
    data
}

/// Reads one named field out of a `Map`-format contract event payload.
fn event_field_i128(env: &Env, data: &soroban_sdk::Val, field: &str) -> i128 {
    let map: soroban_sdk::Map<Symbol, soroban_sdk::Val> = data.try_into_val(env).unwrap();
    map.get(Symbol::new(env, field))
        .unwrap()
        .try_into_val(env)
        .unwrap()
}

#[test]
fn test_set_subscription_amount_by_id_updates_only_target_and_emits_event() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);

    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );
    let first = client.subscribe_additional(
        &user,
        &merchant,
        &2_000_000,
        &86_400,
        &token_addr,
        &None,
    );
    let second = client.subscribe_additional(
        &user,
        &merchant,
        &3_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    client.set_subscription_amount_by_id(&user, &first, &5_000_000);

    let data = assert_id_event(&env, "sub_id_amount_updated", &user, first);
    assert_eq!(event_field_i128(&env, &data, "old_amount"), 2_000_000);
    assert_eq!(event_field_i128(&env, &data, "new_amount"), 5_000_000);

    // Only the targeted ID changed; siblings and the legacy slot are untouched.
    assert_eq!(
        client.get_subscription_by_id(&user, &first).unwrap().amount,
        5_000_000
    );
    assert_eq!(
        client.get_subscription_by_id(&user, &second).unwrap().amount,
        3_000_000
    );
    assert_eq!(client.get_subscription(&user).unwrap().amount, 1_000_000);

    // The new amount takes effect on that ID's next charge.
    let due = client.next_charge_at_by_id(&user, &first).unwrap();
    env.ledger().set_timestamp(due);
    client.charge_subscription(&user, &first);
    assert_eq!(
        client.get_settled_token_revenue(&merchant, &token_addr),
        5_000_000
    );
}

#[test]
fn test_set_subscription_amount_by_id_zero_mirrors_legacy() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);

    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );
    client.set_subscription_amount_by_id(&user, &0, &7_000_000);

    assert_eq!(client.get_subscription(&user).unwrap().amount, 7_000_000);
    assert_eq!(
        client.get_subscription_by_id(&user, &0).unwrap().amount,
        7_000_000
    );
}

#[test]
fn test_set_subscription_amount_by_id_missing_and_invalid_amounts_panic() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );

    // Unknown IDs abort with NoSubscriptionFound.
    assert!(matches!(
        client.try_set_subscription_amount_by_id(&user, &999, &5_000_000),
        Err(Ok(error)) if error == ContractError::NoSubscriptionFound.into()
    ));
    // A non-positive amount is rejected before the record is loaded.
    assert!(matches!(
        client.try_set_subscription_amount_by_id(&user, &0, &0),
        Err(Ok(error)) if error == ContractError::AmountMustBePositive.into()
    ));
}

#[test]
fn test_set_subscription_amount_by_id_requires_admin() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    env.mock_auths(&[]);
    assert!(client
        .try_set_subscription_amount_by_id(&user, &id, &2_000_000)
        .is_err());
    assert_eq!(
        client.get_subscription_by_id(&user, &id).unwrap().amount,
        1_000_000
    );
}

#[test]
fn test_set_subscription_interval_by_id_updates_only_target_and_emits_event() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);

    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );
    let first = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );
    let second = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    client.set_subscription_interval_by_id(&user, &first, &3_600);

    let events = contract_events(&env);
    let (_, topics, data) = events.get(events.len() - 1).unwrap();
    let topic_symbol: Symbol = topics.get(0).unwrap().try_into_val(&env).unwrap();
    let topic_user: Address = topics.get(1).unwrap().try_into_val(&env).unwrap();
    let topic_id: u64 = topics.get(2).unwrap().try_into_val(&env).unwrap();
    let map: soroban_sdk::Map<Symbol, soroban_sdk::Val> = data.try_into_val(&env).unwrap();
    let old_interval: u64 = map
        .get(Symbol::new(&env, "old_interval"))
        .unwrap()
        .try_into_val(&env)
        .unwrap();
    let new_interval: u64 = map
        .get(Symbol::new(&env, "new_interval"))
        .unwrap()
        .try_into_val(&env)
        .unwrap();
    assert_eq!(topic_symbol, Symbol::new(&env, "sub_id_interval_updated"));
    assert_eq!(topic_user, user);
    assert_eq!(topic_id, first);
    assert_eq!((old_interval, new_interval), (86_400, 3_600));

    // Only the targeted ID dropped interval; siblings and the legacy slot hold.
    assert_eq!(
        client.get_subscription_by_id(&user, &first).unwrap().interval,
        3_600
    );
    assert_eq!(
        client
            .get_subscription_by_id(&user, &second)
            .unwrap()
            .interval,
        86_400
    );
    assert_eq!(client.get_subscription(&user).unwrap().interval, 86_400);
}

#[test]
fn test_set_subscription_interval_by_id_zero_mirrors_legacy() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);

    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );
    client.set_subscription_interval_by_id(&user, &0, &7_200);

    assert_eq!(client.get_subscription(&user).unwrap().interval, 7_200);
    assert_eq!(
        client.get_subscription_by_id(&user, &0).unwrap().interval,
        7_200
    );
}

#[test]
fn test_set_subscription_interval_by_id_missing_and_invalid_intervals_panic() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );

    // Unknown IDs abort with NoSubscriptionFound before interval validation.
    assert!(matches!(
        client.try_set_subscription_interval_by_id(&user, &999, &7_200),
        Err(Ok(error)) if error == ContractError::NoSubscriptionFound.into()
    ));
    // Zero interval is rejected with IntervalMustBePositive.
    assert!(matches!(
        client.try_set_subscription_interval_by_id(&user, &0, &0),
        Err(Ok(error)) if error == ContractError::IntervalMustBePositive.into()
    ));
}

#[test]
fn test_set_subscription_interval_by_id_requires_admin() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    env.mock_auths(&[]);
    assert!(client
        .try_set_subscription_interval_by_id(&user, &id, &7_200)
        .is_err());
    assert_eq!(
        client.get_subscription_by_id(&user, &id).unwrap().interval,
        86_400
    );
}

// ─────────────────────────────────────────────────────────────
// Per-ID pause, pause-until and resume lifecycle
// ─────────────────────────────────────────────────────────────

#[test]
fn test_pause_subscription_by_id_sets_paused_and_emits_event() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    client.pause_subscription(&user, &id);

    assert_id_event(&env, "sub_id_paused", &user, id);

    let sub = client.get_subscription_by_id(&user, &id).unwrap();
    assert!(sub.paused);
    assert!(sub.active, "pausing must not deactivate the subscription");
    // The indefinite pause stores the `u64::MAX` sentinel.
    env.as_contract(&contract_id, || {
        let expiry: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::PauseExpiryById(user.clone(), id))
            .unwrap();
        assert_eq!(expiry, u64::MAX);
    });
}

#[test]
fn test_pause_subscription_id_zero_mirrors_legacy_event() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    client.subscribe(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
        &None,
    );

    client.pause_subscription(&user, &0);
    assert_last_user_event(&env, "paused", &user);

    client.resume_subscription(&user, &0);
    assert_last_user_event(&env, "resumed", &user);
    assert!(!client.get_subscription(&user).unwrap().paused);
}

#[test]
fn test_pause_subscription_by_id_missing_and_inactive_panic() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    assert!(matches!(
        client.try_pause_subscription(&user, &999),
        Err(Ok(error)) if error == ContractError::NoSubscriptionFound.into()
    ));

    client.cancel_subscription(&user, &id);
    assert!(matches!(
        client.try_pause_subscription(&user, &id),
        Err(Ok(error)) if error == ContractError::SubscriptionInactive.into()
    ));
}

#[test]
fn test_pause_subscription_until_by_id_enforces_cap_and_invalid_expiry() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    install_admin(&env, &contract_id);
    client.set_max_pause_seconds(&10_000);

    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    // An expiry within the cap is accepted.
    client.pause_subscription_until(&user, &id, &5_000);
    assert!(client.get_subscription_by_id(&user, &id).unwrap().paused);
    client.resume_subscription(&user, &id);

    // A duration beyond the max_pause_seconds cap is rejected.
    assert!(matches!(
        client.try_pause_subscription_until(&user, &id, &20_000),
        Err(Ok(error)) if error == crate::errors::ContractErrorExt::PauseExceedsMaxDuration.into()
    ));
    // A non-future expiry is rejected.
    assert!(matches!(
        client.try_pause_subscription_until(&user, &id, &0),
        Err(Ok(error)) if error == ContractError::InvalidPauseExpiry.into()
    ));
    // The failed calls left the ID chargeable.
    assert!(!client.get_subscription_by_id(&user, &id).unwrap().paused);
}

#[test]
fn test_pause_subscription_until_by_id_auto_resumes_on_charge() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    client.pause_subscription_until(&user, &id, &90_000);
    assert_id_event(&env, "sub_id_pause_until", &user, id);

    // Before expiry the pending charge is refused.
    env.ledger().set_timestamp(86_400);
    assert!(client.try_charge_subscription(&user, &id).is_err());

    // Reaching the expiry auto-resumes the ID and charges it. The emitted
    // event is read before the next call, because the test host resets its
    // event buffer on every top-level invocation.
    env.ledger().set_timestamp(90_000);
    client.charge_subscription(&user, &id);
    assert_eq!(count_user_events(&env, "sub_id_auto_resumed", &user), 1);

    let sub = client.get_subscription_by_id(&user, &id).unwrap();
    assert!(!sub.paused);
    assert!(sub.active);
    assert_eq!(
        client.get_settled_token_revenue(&merchant, &token_addr),
        1_000_000
    );
}

#[test]
fn test_resume_subscription_by_id_clears_per_id_expiry_and_emits_event() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    client.pause_subscription_until(&user, &id, &300_000);
    client.resume_subscription(&user, &id);

    assert_id_event(&env, "sub_id_resumed", &user, id);

    let sub = client.get_subscription_by_id(&user, &id).unwrap();
    assert!(!sub.paused);
    assert!(sub.active);
    env.as_contract(&contract_id, || {
        let expiry: Option<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::PauseExpiryById(user.clone(), id));
        assert_eq!(expiry, None);
    });
}

#[test]
fn test_resume_subscription_by_id_rejects_grace_lapsed() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    env.as_contract(&contract_id, || {
        storage::set_admin(&env, &user);
    });

    let grace_period: u64 = 86_400;
    let interval: u64 = 86_400;
    client.propose_grace_period(&grace_period);
    client.commit_grace_period();

    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &interval,
        &token_addr,
        &None,
    );
    client.pause_subscription(&user, &id);

    env.ledger().with_mut(|l| {
        l.timestamp += interval + grace_period + 1;
    });

    assert!(matches!(
        client.try_resume_subscription(&user, &id),
        Err(Ok(error)) if error == ContractError::ResumeGraceLapsed.into()
    ));
}

#[test]
fn test_pause_subscription_requires_owner_auth() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let id = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    env.mock_auths(&[]);
    assert!(client.try_pause_subscription(&user, &id).is_err());
    assert!(client
        .try_pause_subscription_until(&user, &id, &300_000)
        .is_err());
    assert!(client.try_resume_subscription(&user, &id).is_err());
    assert!(!client.get_subscription_by_id(&user, &id).unwrap().paused);
}

#[test]
fn test_pause_subscription_is_isolated_between_ids() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
    let first = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );
    let second = client.subscribe_additional(
        &user,
        &merchant,
        &1_000_000,
        &86_400,
        &token_addr,
        &None,
    );

    client.pause_subscription(&user, &first);

    assert!(client.get_subscription_by_id(&user, &first).unwrap().paused);
    assert!(!client
        .get_subscription_by_id(&user, &second)
        .unwrap()
        .paused);

    // The unpaused sibling still charges while the paused ID is refused.
    env.ledger().set_timestamp(86_400);
    client.charge_subscription(&user, &second);
    assert_eq!(
        client.get_settled_token_revenue(&merchant, &token_addr),
        1_000_000
    );
    assert!(client.try_charge_subscription(&user, &first).is_err());
}
