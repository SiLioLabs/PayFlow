# Architecture Decision Records

Short records of design decisions that shape PayFlow, with the reason behind each one. Guides describe how things work; an ADR explains why they work that way, so the decision is not undone by accident.

## Records

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-TWO-STEP-ADMIN-CHANGES.md) | Gate high-impact admin changes behind two steps | Accepted |
| [0002](0002-CHARGE-HISTORY-RING-BUFFER.md) | Keep per-subscriber charge history as a 12-entry ring buffer | Accepted |
| [0003](0003-SQLITE-FOR-THE-INDEXER.md) | Use embedded SQLite as the indexer's default store | Accepted |
| [0004](0004-SPLIT-THE-ERROR-ENUM-AT-50-CASES.md) | Split the error enum at Soroban's 50-case limit | Accepted |
| [0005](0005-KEEP-CONTRACT-SPEC-DOCS-SHORT.md) | Keep contract spec docs short to stay under the WASM size limit | Accepted |
| [0006](0006-MERCHANT-DEFINED-SUBSCRIPTION-PLANS.md) | Store merchant-defined subscription plans as separate entries | Proposed |

Records 0001–0005 were written in December 2026 to capture decisions that were already in the code. Their dates are the date of writing, not of the original decision.

## Writing a new ADR

1. Copy [TEMPLATE.md](TEMPLATE.md) to `NNNN-SHORT-TITLE.md` using the next number. File names must be UPPER-KEBAB (`check-doc-links.mjs` enforces this under `docs/`).
2. Fill in context, decision and consequences. Keep it to one screen.
3. Add a row to the table above, and link the ADR from the guide it affects.
4. Do not rewrite an accepted ADR when the decision changes. Write a new one and mark the old one `Superseded by NNNN`.
