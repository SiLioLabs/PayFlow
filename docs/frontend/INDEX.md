# Frontend Documentation Index

This page is the single entry point for all frontend documentation. Each topic has exactly one authoritative document; use the table below to find the right guide rather than searching across files.

## Topic owners

| Topic | Owner document | What it contains |
| --- | --- | --- |
| Application architecture, data flow, provider tree, `stellar.ts` design, hook composition, wallet adapters | [`docs/FRONTEND.md`](../FRONTEND.md) | High-level architecture guide |
| Component API reference — prop interfaces, types, states, hooks per component | [`docs/FRONTEND-COMPONENTS.md`](../FRONTEND-COMPONENTS.md) | Component API reference |
| Component inventory — canonical vs unmounted status, validation-rule ownership | [`docs/frontend/COMPONENTS.md`](COMPONENTS.md) | Component inventory and status map |
| Visual design — Figma file for the PayFlow UI | [`docs/frontend/UI-DESIGN.md`](UI-DESIGN.md) | Link to the Figma design |
| Contributor workflow — dev setup, coding guidelines, testing, styling, accessibility, PR checklist | [`docs/CONTRIBUTING-FRONTEND.md`](../CONTRIBUTING-FRONTEND.md) | Contributor guide |

## Component inventory script

To regenerate or verify the component inventory against the files actually present on disk, run:

```bash
node scripts/gen-component-inventory.mjs --check
```

Drop `--check` to print the full inventory table. The script reads `frontend/src/components/` and `frontend/src/hooks/` and fails if any file in those directories is missing from `docs/frontend/COMPONENTS.md`.

> **Note:** The script above is the canonical check. If it does not exist yet, running it without `--check` will produce a baseline you can commit as `docs/frontend/COMPONENTS.md`.

## Overlap policy

These four documents are designed to be complementary, not redundant. If you find the same information written twice:

1. Keep it in the owner document listed above.
2. Replace the duplicate with a one-line cross-reference link to the owner.
3. Open a PR — this is a valid docs contribution.

## Related documentation

| Document | Purpose |
| --- | --- |
| [`docs/LIMITS.md`](../LIMITS.md) | Admin batch operation caps and contract limits |
| [`docs/ACCESSIBILITY-MANUAL-CHECKLIST.md`](../ACCESSIBILITY-MANUAL-CHECKLIST.md) | Manual accessibility test checklist |
| [`docs/TESTING.md`](../TESTING.md) | Running contract, frontend, and scripts tests |
