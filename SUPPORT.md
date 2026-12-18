# Getting Support

This document explains where to ask questions, report bugs, request features,
and disclose security vulnerabilities.

---

## Choosing the right channel

| What you need | Where to go |
| --- | --- |
| Question about how something works | [GitHub Discussions](#github-discussions) |
| Bug report | [GitHub Issues](#github-issues) |
| Feature request | [GitHub Issues](#github-issues) |
| Security vulnerability | [Security disclosure](#security-disclosure) |
| Contribution question | [GitHub Discussions](#github-discussions) or comment on the relevant issue |

---

## GitHub Discussions

For questions, ideas, and open-ended conversation use
[GitHub Discussions](https://github.com/SiLioLabs/PayFlow/discussions).

This is the right place for:

- "How do I set up the keeper?"
- "What's the recommended batch size for `batch_charge`?"
- "I'm planning a feature — does this design make sense?"
- General feedback and suggestions

Before opening a new discussion, search existing discussions and issues to
check whether your question has already been answered.

---

## GitHub Issues

Use [GitHub Issues](https://github.com/SiLioLabs/PayFlow/issues) to report
reproducible bugs or to request specific features.

**When filing a bug**, include:

- FlowPay version (contract schema version from `get_schema_version()`, and
  frontend package version from `frontend/package.json`)
- Network: Testnet or Mainnet
- Steps to reproduce
- Expected behavior
- Actual behavior (error message, panic string, or unexpected output)
- Relevant transaction IDs or ledger numbers if applicable

**When requesting a feature**, describe:

- The problem you are trying to solve
- Your proposed solution (optional)
- Any alternatives you have considered

Good first issues are labeled
[`good first issue`](https://github.com/SiLioLabs/PayFlow/labels/good%20first%20issue)
in the issue tracker.

---

## Security Disclosure

**Do not open a public GitHub issue for security vulnerabilities.**

If you discover a vulnerability, report it privately through one of these
channels:

- **GitHub Security Advisories:** Use the
  [Security tab](https://github.com/SiLioLabs/PayFlow/security/advisories/new)
  in this repository to submit a private advisory.
- **Email:** security@payflow.dev — for urgent or sensitive reports.
  Use the subject line `[FlowPay Security] Brief description`.

We acknowledge reports within **48 hours** and aim to release a fix within
**14 days** for critical issues.

See [SECURITY.md](SECURITY.md) and [docs/SECURITY.md](docs/SECURITY.md) for
the full security model and disclosure policy.

---

## Contributing

If you want to fix a bug or add a feature yourself, read
[CONTRIBUTING.md](CONTRIBUTING.md) to get started. It covers development
setup, branching, commit style, and the pull request checklist.

Please also read our [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before
participating in the community.
