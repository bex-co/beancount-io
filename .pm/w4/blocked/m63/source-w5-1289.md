# Overview's Cash Flow diagram ignores `cash-flow-role: "investing"` under a cash-named parent: a CD at `Bank:CD` maturing for 500.00 is left out, so April reads "From cash 400.00" when cash rose 100.00 (gap in w4/m3 and w4/m21)

**Severity:** major. The diagram gives wrong amounts, and in one case the wrong direction, with no warning. The Cash Flow page is right for the same month, so the two pages disagree. No ledger data is changed. **Owner:** `dashboard` (client only). **Estimate:** 30–45 minutes including tests. **A2:** `Assets:US:Bank:CD` is the example [ADR003](../../../../docs/adrs/ADR003-dashboard-cash-flow-ledger-roles.md) and the feature's PRFAQ use for this declaration. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 UTC against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, local HEAD `ec74e8765`. The served Overview chunk `ledger._ledgerOwner._ledgerName.index-BzekTEFL.js` has the same logic, so this is not deployment lag. Isolated headless Chrome 158, English, light theme, browser time zone America/Mexico_City, signed in as the owner of the designated disposable ledger `<qa-owner>/qa-20261102-units-by-cost`.

## Repro

Use a disposable ledger whose operating currency is USD. Apart from `open` and `commodity` lines, all of the test ledger's other entries were dated June 2026 or later. Add:

```beancount
2026-01-01 open Assets:Qa-20261201:Bank:Checking
2026-01-01 open Assets:Qa-20261201:Bank:CD
  cash-flow-role: "investing"
2026-01-01 open Income:Qa-20261201
2026-01-01 open Expenses:Qa-20261201
2026-03-01 * "qa-20261201 pay"
  Assets:Qa-20261201:Bank:Checking   1000.00 USD
  Income:Qa-20261201  -1000.00 USD
2026-03-05 * "qa-20261201 groceries"
  Assets:Qa-20261201:Bank:Checking   -300.00 USD
  Expenses:Qa-20261201  300.00 USD
2026-03-10 * "qa-20261201 buy CD"
  Assets:Qa-20261201:Bank:Checking   -500.00 USD
  Assets:Qa-20261201:Bank:CD   500.00 USD
2026-04-10 * "qa-20261201 CD matures"
  Assets:Qa-20261201:Bank:Checking   500.00 USD
  Assets:Qa-20261201:Bank:CD   -500.00 USD
2026-04-12 * "qa-20261201 repairs"
  Assets:Qa-20261201:Bank:Checking   -400.00 USD
  Expenses:Qa-20261201  400.00 USD
```

1. Open the ledger's Overview with `?time=2026-03`, then with `?time=2026-04`.
2. Scroll to **Cash Flow** and open **Flows**, which lists the diagram's amounts as text.
3. Open `/cash-flow?conversion=at_cost` for the same months and compare.

The income and expense flows are right in every case below, so the table leaves them out.

| Ledger | March: diagram | April: diagram | Fresh loads of each month |
| --- | --- | --- | --- |
| `…:Bank:CD`, declared investing (the entries above) | **To cash 700.00** | **From cash 400.00** | 2 at 1440px, 1 at 390px |
| The bank at the second level: `Assets:Qa-20261201Bank:CD` and `:Checking`, same role and entries | **To cash 700.00** | **From cash 400.00** | 2 at 1440px |
| **Control:** the first ledger with only the parent renamed, `Bank` to `Broker` | CD 500.00, To cash 200.00 | CD 500.00 coming in, To cash 100.00 | 1 at 1440px |
| **Correct** | CD 500.00, To cash 200.00 | CD 500.00 coming in, To cash 100.00 | |

In April, cash went up by 100.00, but the diagram says 400.00 was taken out of it. The CD is missing from both months.

The ledger had no errors after any of these edits. The first ledger's six loads had no console errors. The console was not checked on the others.

## Controls

- **Cash Flow page:** on the first ledger, it is right (one load per month at 1440px). It marks `CD` as **declared** under Investing Activities, at -500.00 in March and 500.00 in April. Cash goes from nothing to 200.00, then to 300.00.
- **The declaration works without a cash-named parent.** In May, the second ledger also had 200.00 of income and moved 150.00 to `Assets:Qa-20261201:Locked:Savings`, declared investing. `Savings` is a cash name, but `Locked` is not. The diagram is right: `Locked:Savings` 150.00 and To cash 50.00 (one load). The `Broker` control can't show this, because `Broker:CD` would count as investing without a declaration.
- **API:** `getLedgerAccountDirectives` returns `{"cash-flow-role": "investing"}` for the CD. In March, the assets tree in `getLedgerOverview` has a `Bank` node with `balance: {}`. Its children are `CD` with `balance: {USD: "500.00"}` and `Checking` with 200.00. The dashboard has the data it needs.
- **CLI:** `bea` 0.5.0 from this checkout is right. `bea check` exits 0 on all three versions of the ledger. `bea report cash-flow` lists the CD under Investing at -500.00 in March and 500.00 in April, with a net change of 200.00 and 100.00. For May, it gives `Locked:Savings` -150.00 and a net change of 50.00.

## Root cause

`isSkipped` (`dashboard/src/features/reports/overview/lib/sankey-data-transformer.ts:86`) is true when an account's **own** role is cash. Both callers then skip that account's whole subtree:

- `collect` in `aggregateHierarchyBalance` (line 119) adds up the accounts below a diagram node. The first ledger fails here.
- `traverse` in `extractNodesAtDepth` (line 160) stops before it reads any children. The second ledger fails here.

The API's tree has a node for each parent, whether or not it has an `open` directive. `Bank` matches `/^Assets:.*Bank/i` in `cash-flow/config.ts`, so the code never reaches the CD or reads its declaration. The same happens below any parent that counts as cash, including one whose name ends in `Cash`, `Checking` or `Savings`. `Assets:BankOfAmerica:Brokerage` matches `Bank` too.

The diagram balances itself with whatever is left over, shown as "To cash" (`SAVINGS_NODE`) or "From cash" (`SHORTFALL_NODE`). A missing account therefore changes that amount, and can change its direction.

The Cash Flow page uses a different rule. `isCashAccountByMembership` (`cash-flow/lib/model.ts:252`) starts at the top of the account name. An account without a valid declaration is cash if its parent is cash or its own name matches. A valid declaration always decides for its own account. ADR003 says the statement and the diagram must use one shared code path "so views can never disagree". They share `resolveCashFlowRole`, but not this parent rule.

**Why it was missed.** The check in `traverse` is the older one. `6874028ae` (w4/m21) moved it into `isSkipped` and added the check in `collect`. The w4/m21 findings say that "explicit activity overrides on cash-like names remain eligible". The tests never put a declared account under a cash-named parent node:

- `sankey-data-transformer.test.ts:289` uses `Assets:US:Bank:CD`, but places it directly under `Assets`. The API never returns that shape.
- `overview-chart-units.test.ts:91` uses `Assets:US:ETrade:Cash`, whose parents are not cash.

## Fix

Use the Cash Flow page's rule for the diagram:

1. **Check each account, not its subtree.** For Assets, Liabilities and Expenses, add an account's own `balance` unless `isCashAccountByMembership(account, accountMeta, roots)` says it is cash. Then always visit its children. Do this in both `collect` and `traverse`.
2. **Keep the existing root rules.** Income is always a source, even when declared cash. Equity and unknown roots are still skipped with everything under them (`categorizeAccount` returns `"exclude"`).
3. **Don't name a flow after a cash account.** If a diagram node would be named after a cash account, use the shortest part of the contributing account's name that is not cash. Otherwise, a CD next to another investment would be labelled `Assets:MyBank`, as if the money had gone to the bank. With this naming, the `keep` filter in `expandWhileSingle` (passed at line 342) has nothing left to remove, so delete it.

**Do not just stop skipping subtrees.** If each account still uses only its own role, undeclared sub-accounts of a cash account become investments. `Vault` under a declared-cash `Revolut` and `Vacation` under `Checking` both count as cash today, and must stay that way.

Update the comment on `isExcludedAccount`, or delete the function if nothing uses it. In `dashboard/src/features/reports/AGENTS.md`, replace "every descendant resolves its **own** cash-flow role" (lines 177–179) with the shared rule. No API, schema, translation, dependency, CLI or mobile change is needed.

**Checked as a prototype.** The real `sankey-data-transformer.ts` was bundled outside the dashboard source in three versions: HEAD, the simple change warned against above, and the fix. Each ran on trees with a node for every parent. The first five cases have the same amounts and parent structure as the live tests, with shorter account names. HEAD's results for them match production. "To" and "From" mean To cash and From cash:

| Case | HEAD | Simple change | Fix |
| --- | --- | --- | --- |
| March, `Assets:Us:Bank:CD` | To 700 | CD 500, To 200 | CD 500, To 200 |
| April, the same CD matures | From 400 | CD 500 in, To 100 | CD 500 in, To 100 |
| March, `Assets:MyBank:CD` at the second level | To 700 | CD 500, To 200 | CD 500, To 200 |
| March, `Broker` parent (control) | CD 500, To 200 | unchanged | unchanged |
| May, `Locked:Savings` declared investing (control) | 150, To 50 | unchanged | unchanged |
| `Revolut` declared cash, with an undeclared `Vault` | To 700 | **`Vault` 500, To 200 (wrong)** | To 700 |
| `Checking` with an undeclared `Vacation` | To 700 | **`Vacation` 500, To 200 (wrong)** | To 700 |
| `MyBank:CD` beside `Broker:VTI` | `Broker:VTI` 100, To 600 | `MyBank:CD` 500, `Broker` 100, To 100 | `MyBank:CD` 500, `Broker` 100, To 100 |
| A liability declared cash, with a sub-account declared `financing` | From 300 | loan 200 in, From 100 | loan 200 in, From 100 |

The simple change was tested with the naming rule in step 3, so it differs from the fix only in how it decides what is cash. In the `Broker:VTI` row, the label changes to `Broker` because the assets side now has two nodes, and the diagram only expands a side that has one.

**The existing tests can't tell these versions apart.** In the Overview and Cash Flow folders, each version passes 645 of 648 tests and fails the same three. Those three are in `net-worth-card.test.tsx`. They fail the same way without the prototype setup, because this machine's dependency install predates `@fontsource-variable/geist`. The latest dashboard CI run on `main` (`f93fe7e11`) passed. Two temporary tests showed that each version was really being tested. HEAD failed the `Bank:CD` test, the simple change failed the `Vault` test, and the fix passed both.

**Add tests** that use trees with a node for every parent, and change the test at line 289 to use that shape. Cover:

- every case in the table, including the direction in April and the labels;
- the same accounts with `depth` set to 1, 2 and 3, and with renamed roots;
- a declared account with undeclared sub-accounts, matching what the Cash Flow page does;
- a cash parent with money of its own, which must not be drawn;
- an invalid role under a cash parent, which must stay cash;
- Income declared cash, which must stay a source.

Also add one test that gives the diagram and `buildCashFlowStatement` the same accounts and amounts, without equity postings. "To cash" minus "From cash" must equal the statement's net change.

## Definition of done

- With the entries above, at 1440px and 390px, March's Flows table shows CD 500.00 and To cash 200.00. April's shows CD 500.00 coming in and To cash 100.00, with no "From cash". Both cash amounts match the Cash Flow page.
- The second ledger gives the same amounts. Its CD flow is labelled `Assets:Qa-20261201Bank:CD`, not `Assets:Qa-20261201Bank`.
- The `Broker` and `Locked:Savings` controls do not change.
- Undeclared sub-accounts of a cash account still count as cash.
- The new `Bank:CD` tests fail with the fix reverted. The `Vault` and `Vacation` tests fail with the simple change.
- The dashboard gates pass (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`), and so does `python3 scripts/check-agent-guidance.py`.

## Blast radius

`transformToSankeyData` has one production caller, `cash-flow-sankey.tsx`. Only `MonthCashFlow` on Overview draws that diagram. The same data feeds the diagram, its labels, its tooltips and the Flows table, so one fix covers them all.

`isExcludedAccount` is used only in the transformer. `sankey-colors.ts` uses `categorizeAccount` only for colors, and that function doesn't need to change. The Cash Flow page and the CLI have their own code and are right. The PRFAQ says the mobile app does not read `cash-flow-role`, and a search of `mobile/src` found no use of it. No REST, GraphQL or MCP change is needed.

Ledgers with no declared roles should not change, because without a declaration both rules treat everything below a cash account as cash. This comes from reading the code. The undeclared `Checking` and `Vacation` case agrees with it.

**Adjacent states:** loading, empty months, failed reads, denied access and expired sessions don't need to change. While declarations load, the diagram must still show its pending state. If they fail to load, it must still use account names alone.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for `cash-flow-role`, `Sankey`, `sankey-data-transformer`, `isSkipped`, `isExcludedAccount`, `categorizeAccount`, `aggregateHierarchyBalance`, `extractNodesAtDepth`, `isCashAccountByMembership`, `cashAccountMembership`, `expandSingleSource`, `MonthCashFlow`, `Bank:CD`, "To cash", "From cash", "cash-named" and "declared investing". Also checked the Git history of `sankey-data-transformer.ts`. No existing item covers this. Nearest:

- **[w4/m3](../../done/m3/README.md) (done)** added declared roles to both views. **[w4/m21](../../done/m21/README.md) (done)** made the diagram check accounts below its nodes. This is the gap they left.
- **[w4/1020](../../done/1020.md) (done)** fixed renamed roots in this diagram. **w4/m54 (done)** fixed refunds, shortfalls and flow directions.
- **[1288](./source-w5-1288.md) (open)** is about closing cash on the Cash Flow page. It is in `collectCashAccounts`, a different function in a different file, so neither fix replaces the other. Both rely on a sub-account being able to declare its own role.
- **[1267](../../../w5/1267.md)** and **[1258](../../../w5/1258.md) (both open)** are about the Cash Flow page's account list and fractions of a cent.
- **w5/1057 (done)** made declared cash count under any root on the Cash Flow page.

## Unverified

- In the browser: Liabilities, Expenses, declared-cash parents, the `Broker:VTI` case, renamed roots, several currencies, and account or text filters. The liability, declared-cash parent and `Broker:VTI` cases were run only in the prototype.
- The second ledger and both controls at 390px. Tooltips were not checked.
- Dark theme, other languages, right-to-left layout, print and other browsers.
- Signed-out visitors. They should get the same result, but there is no public repro. No public ledger was searched for this account layout.
- How many real ledgers are affected.
- The fix in real dashboard code.

**Cleanup.** The run made four commits to the ledger's `main.bean`: three test edits and the restore. At the end, the file's 3008 bytes, blob `64a178bd` and SHA-256 matched the snapshot taken before the first write. `main.bean` was the only source file, the ledger had no errors, and no test accounts were left. The four commits stay in its history.
