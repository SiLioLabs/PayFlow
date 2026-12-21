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
