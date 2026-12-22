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
            end_at: Some(now + 30),
            label: None,
        },
    );

    env.ledger().set_timestamp(now + 30);
    client.charge_subscription(&user, &id);

    let completed = client.get_subscription_by_id(&user, &id).unwrap();
    assert!(!completed.active);
    assert_eq!(completed.last_charged, now + 30);
    assert_eq!(
        client.get_subscription_terms_by_id(&user, &id).unwrap().charges_made,
        1
    );
}

#[test]
fn test_by_id_refund_reverses_only_its_charge_and_referral_accounting() {
    let (env, contract_id, token_addr, user, merchant) = setup();
    let client = FlowPayClient::new(&env, &contract_id);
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
    client.cancel_subscription_and_refund_prorated(&user, &merchant, &first);

    assert!(!client.get_subscription_by_id(&user, &first).unwrap().active);
    assert!(client.get_subscription_by_id(&user, &second).unwrap().active);
    assert_eq!(
        TokenClient::new(&env, &token_addr).balance(&merchant),
        1_500_000
    );
}
