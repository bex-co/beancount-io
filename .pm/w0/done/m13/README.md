# w0 · m13 — A posting on a one-currency account takes that account's currency

**Worker:** worker1 **Goal:** in the dashboard's New Entry, a posting on an account the ledger opened for one currency (a EUR card, a fund, vacation hours) takes that currency. A currency the account refuses is flagged before Create, so a foreign-currency entry saves on the first try. The account read that makes this possible carries each account's `open` currencies on GraphQL, REST and MCP alike. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | The account read returns each account's `open` currencies on GraphQL, REST and MCP — **DONE** | 50m | — |
| [t002](./done/t002.md) | New Entry gives a posting its account's currency and flags a currency the account refuses (w5/1475) — **DONE** | 45m | t001 |
| [t003](./done/t003.md) | Production check after the backend-v2 and dashboard deploys — **DONE** | 20m | t002 |
| [t004](./done/t004.md) | Adoption surface — **DONE** | 15m | t001, t002 |
| [t005](./done/t005.md) | Simplify — **DONE** | 20m | t004 |
| [t006](./done/t006.md) | Test coverage — **DONE** | 30m | t004 |
| [t007](./done/t007.md) | Closeout — **DONE** | 15m | t003, t006 |

## Unblocked

**Unblocked 2026-12-09** — the production deploy of 2026-12-09 cleared it. `https://beancount.io/api-gateway/schema.graphql` lists `currencies: [String!]!` on `LedgerAccountItem`, and the dashboard serves the entry chunk `main-DsQ1_c9E.js`, built at `f29e9e737`, which contains `536d156c9` (this milestone's backend-v2 and dashboard commit). That chunk carries "so the ledger will refuse". t003's production check then held at both widths, recorded in [t003](./done/t003.md), and t007 closed the milestone.

History of the block:

**Blocked 2026-12-08.** Every implementation and closing task that can run here is done. What is left is the production check, t003, and the Closeout, t007, which depends on it.

- **Blocker:** production does not carry the change, and production does not deploy from `main` automatically. Every New Entry bullet of the definition of done is checked on production. On 2026-12-08, after the landing, `https://beancount.io/api-gateway/schema.graphql` still lists `LedgerAccountItem` without `currencies`.
- **Landed on `main`:** `536d156c9` (backend-v2, dashboard, and the CLI's pinned v1 spec; t001, t002 and the closing tasks t004–t006).
  - The account read returns `currencies` per account on GraphQL, REST and MCP, `[]` for an unrestricted account, described the same way on all three. The backend-v2 parity suite passes.
  - New Entry's Transaction and Balance tabs give a posting its account's one currency unless the reader chose one, list the account's currencies first, and flag a currency the account refuses, in all 15 locales.
  - Rendered and parity tests cover each part and fail on the pre-change code. The dashboard, backend-v2 and CLI gates pass. No browser run against a local build was made, so 1440×1000 and 390×844 are unchecked until t003.
- **Unblock:** the owner deploys backend-v2 and then the dashboard from `main`, both at or after `536d156c9`. Order matters: the dashboard's `GetLedgerAccountDirectives` now selects `currencies`, so a dashboard served against a backend-v2 older than this commit gets a validation error on that read (the Accounts page, Budget and New Entry's account checks use it). A dashboard deploy that m11 or m12 waits on, taken at or after this commit, needs this backend-v2 deploy first. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t003 as written.
  - Check that `https://beancount.io/api-gateway/schema.graphql` lists `currencies` on `LedgerAccountItem`, and that the served dashboard's English strings carry "is open for … only, so the ledger will refuse".
  - With the QA account, read `currencies` for `Expenses:Vacation` (`["VACHR"]`) and an unrestricted account (`[]`) on GraphQL, `GET /api-gateway/v1/ledgers/{owner}/{name}/account-directives` and the MCP `ledgerAccountDirectives` resource, on a ledger with [source-w5-1475.md](./source-w5-1475.md)'s chart.
  - At 1440×1000 and 390×844, repeat the source note's repro and each New Entry bullet below with mutations aborted. Record the evidence in t003, then run t007.

## Definition of done

- `Query.getLedgerAccountDirectives`, `GET /api-gateway/v1/ledgers/{owner}/{name}/account-directives` and the MCP `ledgerAccountDirectives` resource each return, per account, the currencies of its `open` directive, as an empty list for an unrestricted account. The backend-v2 parity suite passes.
- On production, on a ledger with [source-w5-1475.md](./source-w5-1475.md)'s chart:
  - picking `Expenses:Vacation` and `Assets:US:Hoogle:Vacation` sets both postings to `VACHR`, and Create sends `8 VACHR` and `-8 VACHR`;
  - picking `Expenses:Food:Groceries` keeps the ledger's currency, and a currency the reader chose before picking the account is kept;
  - typing `USD` on `Expenses:Vacation` shows a notice under the field before Create, and the reader can still type any currency;
  - the Balance tab follows the same rule.
- Rendered and resolver tests fail on the pre-change code; dashboard and backend-v2 gates pass.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w0` item 3, 2026-12-07, routed to w0 by the user via `/pmx` on 2026-12-08. It promotes w5/1475, filed by the `dashboard-qa` routine; its full report is kept here: [source-w5-1475.md](./source-w5-1475.md).
- **Evidence:**
  - Failure on the shipped production surface: w5/1475 (2026-12-06). A posting on an account opened for `VACHR` goes out as `8 USD`, the currency list offers all nine currencies for it, and the ledger refuses the entry. Re-verified at `45245329c`: `GetLedgerAccountDirectives` (`dashboard/src/features/ledger-data/accounts/graphql/accounts.graphql`) carries no currencies.
  - The same need on the phone: [w21/228](../../../w21/blocked/228.md) (mobile QA, 2026-10-21, major). It has been blocked since then on, among other things, "where account constraint currencies come from". t001 answers that part, and mobile can read the same field.
  - A user of the product wrote in [#176](https://github.com/bex-co/beancount-io/issues/176) (2026-09-10) that they "hold assets in more than one currency".
- **Goal linkage:** **A2 — Frictionless onboarding.** A newcomer's everyday entries on a foreign-currency or fund account save without changing each posting by hand. **A1:** the MCP `ledgerAccountDirectives` resource tells an agent which currencies an account takes before it writes.
- **Expected outcome:** after the deploys, someone with a EUR account on a USD ledger picks the accounts, types one amount and saves on the first try. Production logs should show dashboard entry writes refused for a currency outside the account's `open` list fall toward zero; the owner reads those logs.
- **Why now:** w5/1221 (a blank posting takes the other currency's residual) was resolved on 2026-12-07 in the same form, so this finishes the multi-currency path on fresh code. The field also removes one of w21/228's three blockers.
- **Field shape:** an additive read field, `currencies` (a list of strings, empty when unrestricted), as w5/1475 proposed. The user accepted it by routing the brainstorm item, whose only stated irreversible part was this public field. Once mobile reads it, it stays.
- **Adoption surface:** included. The field is part of the public REST, GraphQL and MCP contracts, and New Entry's currency behaviour is what a reader sees.

## Scope and dedupe

w5/1221 (the blank balancing posting) was part of the brainstorm item and is already done in w5. w21/228's price (`@`/`@@`) path and its mobile form design stay with w21/228. Add Budget's currency on restricted accounts is not covered here.
