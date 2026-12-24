//! Migration and schema-version entrypoints for `FlowPay`.

use crate::*;
use soroban_sdk::{contractimpl, Address, Env, String, Vec};

#[contractimpl]
impl FlowPay {
    // ─────────────────────────────────────────────────────────────
    // State migration
    // ─────────────────────────────────────────────────────────────

    /// Migrates the listed accounts toward the latest schema version. Admin only.
    //
    // Batch-safe and idempotent per account: an account already processed by an
    // earlier call is skipped. This does **not** advance `SchemaVersion`. Call
    // `finalize_migration` once every account is done. See `migration::migrate`.
    pub fn migrate(env: Env, users: Vec<Address>) {
        migration::migrate(&env, users);
    }

    /// Completes the schema migration. Admin only.
    //
    // Advances `SchemaVersion` to the current version, which unblocks new
    // subscriptions, but only once at least `expected_total` accounts have been
    // processed by `migrate`. Idempotent after completion.
    //
    // # Errors
    //
    // `MigrationIncomplete` (53) when `migrated_accounts < expected_total`.
    // `MigrationIncomplete` (52) when `migrated_accounts < expected_total`.
    pub fn finalize_migration(env: Env, expected_total: u64) {
        migration::finalize(&env, expected_total);
    }

    /// Returns the migration progress: stored schema version, target version,
    /// accounts processed so far, and whether the migration is complete.
    /// Read-only, no auth required.
    pub fn get_migration_progress(env: Env) -> migration::MigrationProgress {
        migration::get_migration_progress(&env)
    }

    /// Returns the current storage schema version.
    pub fn get_schema_version(env: Env) -> u32 {
        migration::get_schema_version(&env)
    }

    /// Returns the release version of the running WASM (the `version` in
    /// `contract/Cargo.toml`, embedded at build time). Unlike
    /// `get_schema_version`, which tracks the storage layout, this ties a
    /// deployed contract to a release. Read-only, no auth required.
    pub fn get_version(env: Env) -> String {
        String::from_str(&env, CONTRACT_VERSION)
    }
}
