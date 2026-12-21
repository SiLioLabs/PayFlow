# Security Policy

This file is the vulnerability disclosure policy for PayFlow (the `FlowPay` Soroban contract and its tooling). The technical security documentation (trust model, authorization matrix, threat model, audit preparation, secret handling) lives in [`docs/security/SECURITY-MODEL.md`](docs/security/SECURITY-MODEL.md).

## Project status

PayFlow is deployed on Testnet only and has not been formally audited. Treat the contract as experimental until an independent review is complete (see the [audit roadmap](docs/security/SECURITY-MODEL.md#audit-roadmap)).

## Reporting a vulnerability

**Do not open a public issue, pull request or discussion for a security vulnerability.** Report it privately through one of these channels:

- **GitHub Security Advisories:** open a private security advisory in this repository.
- **Email:** security@payflow.dev, with the subject line `[FlowPay Security] short description`.

Please include:

- A short description of the issue and the affected component (contract function, script, or frontend area).
- Reproduction steps, or a proof of concept if you have one.
- The expected impact (for example loss of funds, denial of service, privilege escalation).
- Any logs, traces, transaction hashes or contract IDs that help triage.
- The commit or version you tested.

## What to expect

We aim to acknowledge reports within 48 hours and to provide a fix or mitigation plan as quickly as possible for critical issues. Please give us a reasonable chance to remediate before any public disclosure.

## Scope

In scope: the contract in `contract/`, the vesting contract in `vesting/`, and the operational scripts and frontend in this repository. Findings that depend on a compromised admin key are still useful, but the admin role is a documented high-trust role (see the [trust assumptions](docs/security/SECURITY-MODEL.md#roles-and-trust-assumptions)).

## Exposed secrets

If you find a secret key or credential committed to this repository, report it through the channels above rather than a public issue. All testnet secret keys that were previously committed are considered burned; see [secrets and testnet keys](docs/security/SECURITY-MODEL.md#secrets-and-testnet-keys).
```bash
# macOS
brew install gitleaks

# Linux
wget https://github.com/gitleaks/gitleaks/releases/download/v8.18.0/gitleaks_8.18.0_linux_x64.tar.gz
tar -xzf gitleaks_8.18.0_linux_x64.tar.gz
sudo mv gitleaks /usr/local/bin/

# Windows
choco install gitleaks
```

### Manual Scanning

```bash
# Scan entire repository
gitleaks detect --config .gitleaks.toml --verbose

# Scan staged changes (pre-commit)
gitleaks protect --staged --config .gitleaks.toml --verbose

# Scan staged changes without gitleaks
npm run secrets:scan

# Scan specific commits
gitleaks detect --log-opts="--all" --config .gitleaks.toml
```

### Pre-commit Hook

The repository includes a pre-commit hook at `.husky/pre-commit-secret-scan` that runs gitleaks when installed, otherwise it uses the built-in Node scanner. To enable:

```bash
npm install  # Installs husky and sets up git hooks
```

The Node fallback checks staged files for Stellar secret keys, configured API-key patterns, `.env` files, and testnet account files. Example and template paths are allowlisted in `.gitleaks.toml`. Gitleaks also includes its broader built-in rule set, so install it when available.

## Best Practices

### For Contributors

✅ **DO:**
- Run `gitleaks detect` before pushing
- Use `.example` or `.template` files for configuration templates
- Store secrets in environment variables or secure credential stores
- Use `.gitignore` for any files containing sensitive data
- Review git history before making repositories public

❌ **DON'T:**
- Commit secret keys, passwords, or API tokens
- Store secrets in configuration files tracked by git
- Use production credentials in test/development code
- Share secret keys via email, chat, or screenshots
- Reuse testnet keys for mainnet

### For Maintainers

- Regularly audit `.gitignore` for complete coverage
- Review PRs for accidentally committed secrets
- Rotate any secrets that are accidentally exposed
- Keep secret scanning tools updated
- Document security practices clearly

## Mainnet Deployment

**CRITICAL**: Never use testnet keys, development seeds, or any credentials from this repository for mainnet deployments. Always:

1. Generate fresh keypairs for mainnet
2. Use hardware wallets or secure key management systems for mainnet admin keys
3. Store mainnet secrets in encrypted vaults (1Password, AWS Secrets Manager, etc.)
4. Enable multi-signature for critical mainnet operations
5. Regularly rotate credentials and audit access logs

## Incident Response

If secrets are accidentally committed:

1. **Immediately** rotate the exposed credentials
2. Remove the secret from git history using `git filter-repo` or similar
3. Update `.gitignore` to prevent recurrence
4. Notify affected users if necessary
5. Document the incident and remediation steps

## Local Security Checks

Before pushing, run these locally:
- Secret scanning with `npm run secrets:scan` (staged changes); use `gitleaks detect` for a full-repository scan
- Make sure `testnet-accounts.json` is not in committed files
- Dependency audits: `npm audit` in `frontend/` and `scripts/`, `cargo audit` in `contract/` and `vesting/`

## Contact

For security concerns, contact the maintainers via GitHub security advisories or the project's designated security contact.
