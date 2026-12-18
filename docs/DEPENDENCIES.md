# Dependency Management Policy

Dependencies are updated manually; no bot opens update PRs.

## Workspaces

| Location | Ecosystem | Lockfile |
| --- | --- | --- |
| `contract/` | Cargo | `contract/Cargo.lock` |
| `vesting/` | Cargo | `Cargo.lock` (workspace root) |
| `frontend/` | npm | `frontend/package-lock.json` |
| `scripts/` | npm | `scripts/package-lock.json` |
| root | npm | `package-lock.json` |

## Routine

1. Check for updates: `npm outdated` in each npm package, `cargo outdated` (if installed) in each Cargo workspace.
2. Update one ecosystem at a time and keep the PR small.
3. Run the local checks in [`development/LOCAL-CHECKS.md`](development/LOCAL-CHECKS.md).
4. Run the audits: `npm audit` in `frontend/` and `scripts/`, `cargo audit --config audit.toml` for the Cargo workspaces. Advisory exceptions live in `audit.toml` and need a reason.
5. Note breaking changes in `CHANGELOG.md`.

## Adding a dependency

- Justify it in the PR description.
- Prefer pinned or caret ranges consistent with the existing manifest.
- Re-run the audits after adding it.

## Security updates

Fix high and critical advisories promptly. If a fix needs a major upgrade that cannot land now, record the advisory and the reason in `audit.toml` (Rust) or the PR description (npm).
