# Cash Flow leaves out cash held in an account that has a sub-account: opening an empty `Checking:Vacation` changes March's cash from "100.00 → 70.00" to "30.00 → –" (gap in w3-routine/m16)

**Severity:** major. The statement and its exports give wrong opening and closing cash, with no warning. Net change stays right, so the three totals still add up and the error is easy to miss. No ledger data is changed. **Owner:** `dashboard` (client only). **Estimate:** 30–45 minutes including tests. **A2:** splitting a savings goal out of a checking account is an ordinary early step, and it should not make the checking balance disappear. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 UTC against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`. Isolated headless Chrome 158, English, signed in as the owner of the designated disposable ledger `<qa-owner>/qa-20261102-units-by-cost`. The cause is also in local HEAD (`6d1e6edb2`; `dashboard/` is unchanged at `990f15f52`), so this is not deployment lag.

## Repro

Use a disposable ledger whose operating currency is USD, with default Fava options. The test ledger had no other USD cash. Apart from `open` and `commodity` lines, all its other entries were dated June 2026 or later. Add:

```beancount
2026-01-01 open Assets:Qa-20261201:Checking
2026-01-01 open Income:Qa-20261201
2026-01-01 open Expenses:Qa-20261201
2026-02-01 * "qa-20261201 pay"
  Assets:Qa-20261201:Checking   100.00 USD
  Income:Qa-20261201  -100.00 USD
2026-03-05 * "qa-20261201 groceries"
  Assets:Qa-20261201:Checking   -30.00 USD
  Expenses:Qa-20261201  30.00 USD
```

1. Open `/cash-flow?time=2026-03&conversion=at_cost`. Opening, closing and net change are correct: 100.00, 70.00 and -30.00.
2. Add only this line, which moves no money, and reload:

   ```beancount
   2026-03-10 open Assets:Qa-20261201:Checking:Vacation
   ```

   Opening cash becomes **30.00** and closing cash becomes a dash. **Cash & cash equivalents in this report** lists no accounts.
3. Add a deposit to the sub-account, then open `/cash-flow?time=2026-04&conversion=at_cost`:

   ```beancount
   2026-04-02 * "qa-20261201 save for vacation"
     Assets:Qa-20261201:Checking:Vacation   40.00 USD
     Income:Qa-20261201  -40.00 USD
   ```

   The statement counts only the 40.00 in the sub-account. The 70.00 in `Checking` is missing.

The ledger had no errors at any step.

| Period and state | Page: start → end | Correct: start → end | Net change (page and correct) | Fresh loads |
| --- | --- | --- | --- | --- |
| March, no sub-account (**control**) | 100.00 → 70.00 | 100.00 → 70.00 | -30.00 | 1 at 1440px |
| March, empty sub-account | **30.00 → –** | 100.00 → 70.00 | -30.00 | 2 at 1440px, 1 at 390px |
| April, both accounts hold money | **– → 40.00** | 70.00 → 110.00 | 40.00 | 2 at 1440px, 1 at 390px |

- **February** is still correct (– → 100.00) after step 2, because the sub-account is not open yet.
- **Console:** the step 2 loads were checked for console errors and had none. The April loads were not checked.
- **A false negative balance:** in an earlier test, one month's entries put 100.00 in the parent and 40.00 in its sub-account. The page showed **-100.00 → 40.00**, where the correct figures were 0.00 → 140.00. That test also had `account-journal-include-children "false"` and `invert-income-liabilities-equity "true"` set. The table above used default options, so neither option is needed to cause the bug.
- **Exports:** April's CSV and Markdown both say 0.00 at period start and 40.00 at period end.

## Controls

- **API:** `getLedgerBalanceSheet` (April, At Cost) is right. `Checking` has `balance: {USD: "70.00"}`, its own money, and `balanceChildren: {USD: "110.00"}`, which includes `Vacation`. In step 2, `Checking` still has `balance: {USD: "70.00"}`, and `Vacation` is returned as an empty child.
- **BQL:** the Query API returns 70.00 for `Checking` at the end of March. At the end of April it returns 70.00 for `Checking` and 40.00 for `Vacation`.
- **CLI:** `bea` 0.5.0 from this checkout, run on the same entries, is right. `bea check` exits 0. `bea report cash-flow` gives March 100.00 → 70.00 and April 70.00 → 110.00, and lists both accounts as cash.

## Root cause

In `dashboard/src/features/reports/cash-flow/lib/model.ts`, the `visit` function in `collectCashAccounts` (lines 289–316) returns as soon as it has visited a node's children (lines 301–304). It never adds the node's own `balance`, so it counts cash only in accounts with no children. The API returns a sub-account as soon as it is open, even if it is empty, so one `open` line is enough to cause this.

Closing cash is the sum of those accounts (line 470). Opening cash is closing minus net change (line 473), so it is wrong by the same amount. Net change comes from the non-cash activity rows, so it stays right. The reconciliation check looks only at movements, so it can't catch this.

The early return has been there since the page was added (`476727694`). w3-routine/m16 (`5b783ab16`) fixed the same mistake for movement rows and the activity tree, but not for closing balances. Its limits list "live parent cash-account balances" as unverified.

## Fix

In `collectCashAccounts`, if a node is cash, add its money whether or not it has children. Then visit its children with the same inherited role:

- **With children:** use the node's own `balance`.
- **Without children:** keep using `balanceChildren ?? balance`. In the all-time At Cost tree, the two matched on every account without children that was compared, including accounts with lots held at cost.

**Do not use a parent's `balanceChildren`.** It would count each sub-account twice. It would also count a sub-account that declares `cash-flow-role: "investing"`, such as a CD under `Checking`, as cash.

A parent with no money of its own has `balance: {}`, so it still adds no row. `buildCashAccountForest` makes a flat list, so a parent and its sub-account can both be listed without being added twice. No API, schema, translation or CLI change is needed.

**Checked as a prototype.** The real `model.ts` was bundled outside the repository's source, at HEAD and with this change, and run on trees in the API's shape:

| Case | HEAD: start → end | With the change |
| --- | --- | --- |
| March, no sub-account (control) | 100.00 → 70.00 | unchanged |
| March, empty sub-account | 30.00 → nothing | 100.00 → 70.00 |
| April, both accounts hold money | 0.00 → 40.00 | 70.00 → 110.00 |
| 40.00 moved from `Checking` (110.00) to a sub-account declared `investing` | 40.00 → nothing | 110.00 → 70.00 |
| Parent with no money of its own, two sub-accounts (control) | 70.00 → 110.00 | unchanged |

**Three existing tests use the wrong shape.** All 190 tests in the Cash Flow folder and the two Cash Flow export test files (`cash-flow-export` and `cash-flow-zero-summary`) pass at HEAD. With the change, 187 pass and three tests in `lib/__tests__/model.test.ts` fail:

- "collects cash subtrees without double-counting nested cash accounts"
- "keeps the declared source when a cash leaf sits under a heuristic-cash ancestor"
- "pulls a declared non-cash account out of a heuristic-cash subtree"

Their `treeNode` helper sets both `balance` and `balanceChildren` to the parent's rollup. Each one fails because `Assets:Bank` is added with that rollup. The API returns `balance: {}` for a parent with no money of its own. Give those parents `balance: {}` and keep the rollup in `balanceChildren`. Do not change what the tests expect. In particular, do not make them pass by skipping parents.

**Add tests** that build the full statement from trees in the API's shape. Cover:

- an empty sub-account, and a parent and sub-account that both hold money: opening, closing, net change and the listed cash accounts;
- a cash parent with a sub-account declared `investing`, and a non-cash parent that has its own balance and a cash sub-account;
- three levels of accounts, each with its own money, and a parent and sub-account in different currencies;
- a parent declared `cash` under Liabilities, with its own money and a sub-account;
- the account panel and the CSV and Markdown exports for the case where both accounts hold money.

Also add the closing-balance rule to `dashboard/src/features/reports/AGENTS.md`, next to its rule about parent movements: a cash parent's own `balance` counts once, and its `balanceChildren` is never used for closing cash.

## Definition of done

- Repeating the repro at 1440px and 390px, March reads 100.00 → 70.00 both before and after the empty sub-account is opened. April reads 70.00 → 110.00. Net change is still -30.00 and 40.00.
- In March, `Checking` is listed at 70.00 in both **Net change in cash & equivalents** and **Cash & cash equivalents in this report**. In April, both list `Checking` at 70.00 and `Vacation` at 40.00.
- April's CSV and Markdown say 70.00 at period start and 110.00 at period end, and April's figures match `bea report cash-flow` on the same entries.
- A sub-account declared `investing` is not counted as cash, and its parent's own money is.
- `/ledger/open_ledger/example/cash-flow?time=2016` still reads 8,213.87 → 6,763.51 with a net change of -1,450.36. These are w3-routine/m16's figures, and the live page still showed them on 2026-12-01 (At Cost, default interval).
- The new tests for a parent's own money fail with the fix reverted, and the dashboard gates pass (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`).

## Blast radius

The Cash Flow page is the only production caller of `collectCashAccounts` (`cash-flow/index.tsx:166`). It runs the function on the Assets, Liabilities and Equity trees, so a parent declared `cash` under any of them uses the same code. The result feeds the opening and closing totals, both account lists, the exports, and the note that cash accounts were inferred from their names (`hasHeuristicCashAccounts`). If every counted cash account is dropped, that note can go missing too. This last point comes from reading the code.

Activity rows, net change, the charts and their period data don't use this list. The CLI has its own code and is right. A search of the mobile and backend source for closing-cash code by name found nothing. No REST, GraphQL or MCP change is needed.

**Adjacent states:** loading, failed reads, denied access, expired sessions, the "no cash accounts" page and the reconciliation error don't need to change. The empty state also depends on `closing`. If a period has no activity rows, and all its cash is in parents that have sub-accounts, reading the code suggests the page says it has no data. With the fix, it should show the balance. Add a test for this too.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for `collectCashAccounts`, `CashAccountSnapshot`, `closingCashAccounts`, `balanceChildren`, "Period Start", "Period End", "parent account", "own balance", "own postings", "empty sub-account", and parent or sub-account wording near opening or closing cash. Also checked every note title that mentions Cash Flow, and the Git history of `model.ts`. No existing item covers this. Nearest:

- **w3-routine/m16 (done)** kept parents' movements but not their closing balances. This is the gap it left.
- **w5/1267 (open)** is in the same function, but covers cash accounts that end the period empty, and says totals do not change. Its fix keeps only accounts without children, so it would not fix this. If both are done, do not list a parent such as `Assets:Bank` that only groups other accounts. An empty parent should be listed only if it has its own `open` directive.
- **w5/1284 (open)** is the same kind of mistake in the treemaps. It says w3-routine/m16 fixed this for Cash Flow, which is true only for movements.
- **w4/1030 (done)** fixed parents' own balances on Overview. **w3-routine/396 (done)** is about account filters.
- **w5/1258 (open)** is about fractions of a cent. **w4/1022** and **w5/1057 (both done)** are about renamed roots and declared cash outside Assets.

## Unverified

- In the browser: `cash-flow-role` declarations, Liabilities and Equity, more than two levels, several currencies, other conversions, account or text filters, and renamed roots. The `investing` case was run only in the prototype.
- Print / Save as PDF, other languages, right-to-left layout, dark theme and other browsers.
- The missing note about inferred accounts, and the empty state described under Adjacent states. Both come from reading the code.
- How many real ledgers are affected. Four public ledgers were checked all-time, and none had a cash-named parent with its own balance, so there is no public repro. This was not a survey of all public ledgers.
- Screenshots. The page scrolls inside its own panel, so the saved ones cut off before the cash totals. The page figures here were read from the page's text.
- The fix in real dashboard code.

**Cleanup.** The test made six commits to the ledger's `main.bean`: five test edits and the restore. At the end, the file's 3008 bytes, blob `64a178bd` and SHA-256 matched the snapshot taken before the first write. `main.bean` was the only source file, the ledger had no errors, and the three Fava options changed during testing were back to their defaults. The six commits stay in its history.
