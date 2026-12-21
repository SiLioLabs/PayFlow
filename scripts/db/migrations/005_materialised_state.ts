import { Knex } from 'knex';

/**
 * Migration 005: Materialised current-state tables.
 *
 * Adds `subscriptions` and `merchants` tables that hold the current state
 * derived from the append-only `events` table. These tables are maintained
 * by the indexer in the same transaction as event ingestion and can be
 * rebuilt from scratch by replaying events (see `scripts/rebuild-state.ts`).
 *
 * All statements are idempotent so the migration can be safely re-run.
 */
export async function up(knex: Knex): Promise<void> {
  const hasSubscriptions = await knex.schema.hasTable('subscriptions');
  if (!hasSubscriptions) {
    await knex.schema.createTable('subscriptions', (table) => {
      // Composite natural key: a subscriber can have at most one active
      // subscription per merchant. Suitable for upserts via ON CONFLICT.
      table.string('user').notNullable();
      table.string('merchant').notNullable();

      // Current subscription state.
      table.string('amount').notNullable().defaultTo('0');
      table.string('interval').notNullable().defaultTo('monthly');
      table.string('status').notNullable().defaultTo('active');
      table.boolean('active').notNullable().defaultTo(true);
      table.boolean('paused').notNullable().defaultTo(false);

      // Timestamps (stored as ISO strings / epoch ms depending on driver).
      table.bigInteger('last_charged').nullable();
      table.bigInteger('next_charge').nullable();

      // JSON array of charge records: [{ amount, timestamp, txHash }]
      table.text('charge_history').notNullable().defaultTo('[]');

      table.bigInteger('updated_at').notNullable();

      table.primary(['user', 'merchant']);
    });

    await knex.schema.alterTable('subscriptions', (table) => {
      table.index(['merchant'], 'idx_subscriptions_merchant');
      table.index(['user'], 'idx_subscriptions_user');
      table.index(['active'], 'idx_subscriptions_active');
      table.index(['next_charge'], 'idx_subscriptions_next_charge');
      table.index(['status'], 'idx_subscriptions_status');
    });
  }

  const hasMerchants = await knex.schema.hasTable('merchants');
  if (!hasMerchants) {
    await knex.schema.createTable('merchants', (table) => {
      table.string('merchant').primary();

      table.integer('subscriber_count').notNullable().defaultTo(0);
      table.integer('active_subscriber_count').notNullable().defaultTo(0);
      table.integer('cancellation_count').notNullable().defaultTo(0);

      // Monetary aggregates stored as strings to avoid precision loss.
      table.string('total_revenue').notNullable().defaultTo('0');
      table.string('total_fees').notNullable().defaultTo('0');

      table.bigInteger('updated_at').notNullable();
    });

    await knex.schema.alterTable('merchants', (table) => {
      table.index(['active_subscriber_count'], 'idx_merchants_active_subscribers');
      table.index(['total_revenue'], 'idx_merchants_total_revenue');
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('merchants');
  await knex.schema.dropTableIfExists('subscriptions');
}