# Reports Feature

## Purpose

Financial report visualizations — overview, balance sheet, income statement, trial balance, account detail.

## Sub-Report Structure

Each sub-report is a self-contained directory:

| Sub-report          | Key Components                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `overview/`         | Dashboard cards and Sankey cash flow chart (`overview/components/cash-flow-sankey.tsx`), data pipeline              |
| `balance-sheet/`    | Tree maps (`hierarchy-tree-map.tsx`), lists (`hierarchy-list.tsx`), line charts (`line-chart.tsx`)                  |
| `income-statement/` | Date-balance charts with single/stacked variants, SSR-safe loader                                                   |
| `cash-flow/`        | Operating/investing/financing statement from interval totals + closing CCE balances, SSR-safe loader                |
| `trial-balance/`    | Simple tabular report                                                                                               |
| `account/`          | Individual account detail view                                                                                      |
| `export/`           | Shared Balance Sheet, Income Statement, and Cash Flow export model with CSV, Markdown, and semantic print renderers |

## Financial Statement Exports

Statement-specific export code belongs in `features/reports/export/`; it shares
the report pages' already-filtered hierarchies and must not refetch or bypass
their access path. Keep renderer-neutral statement modeling separate from CSV,
Markdown, and print renderers. Generic escaping and download lifecycle code
belongs in `common/lib/export/`, where BQL and legacy table exports reuse it.
The browser print flow is labeled **Print / Save as PDF** because the browser—not
the app—creates the PDF. Balance Sheet, Income Statement, and Cash Flow are the
supported statement exports (`docs/adrs/ADR023-dashboard-cash-flow-report.md`).
Label the statement action **Export**, not **Download**, because it generates a
new representation of the filtered report. Reserve **Download** for existing
files and assets.

Treat these exports as unaudited management statements, never as attested or
certified reports. Use Beancount's ledger title as the reporting entity, resolve
concrete Fava time selections into inclusive reporting dates, and disclose when
the ledger name is used as an entity fallback, the period is implicit, or
filters make the statement partial. Printed statement signs follow
financial-statement presentation (income, liabilities, equity, and net profit
are inverted from their credit ledger signs); CSV keeps both the raw ledger
amount and display amount. Non-currency commodities remain ledger units and
must not be labeled or validated as currencies.

Income Statement Markdown and print exports use a single-step primary statement:
total revenue and other income, total expenses, then net income or net loss. The
full Beancount hierarchy belongs in a separately labeled supporting-account
appendix with root totals removed. A report is single-currency only when every
exported amount uses the selected or primary presentation currency. Otherwise,
label it as a multi-unit management schedule, warn against adding across units,
and direct the user to select a presentation currency before external use.

Balance Sheet Markdown and print exports put an accounting-equation control
summary first: total assets, total liabilities, total equity, total liabilities
and equity, and the exact per-unit reconciliation difference. Keep a statement
with any nonzero difference labeled as an internal draft; never create a silent
balancing adjustment. Put the complete hierarchy in a new-page supporting
appendix and move each root total below its detail rows. Apply the multi-unit
management-schedule rules to Balance Sheets as well as Income Statements. The
current hierarchy payload has no maturity or liquidity metadata, so disclose
that current/non-current classifications are unavailable and never infer them
from account names.

Cash Flow Markdown and print exports open with the summary: net cash from
operating, investing, and financing activities, then the bottom line (opening
cash and equivalents, net change, closing cash and equivalents). Account detail
per activity follows as supporting sections. The operating/investing/financing
split and the cash & equivalents set are resolved per account by
`cash-flow/lib/role-resolver.ts`: a `cash-flow-role` declaration on the
account's `open` directive wins (see `docs/adrs/ADR003-dashboard-cash-flow-ledger-roles.md`);
otherwise the heuristics in `cash-flow/config.ts` (account types and names)
apply. The classification and CCE-set disclosure notices must appear for every
row still resolved by heuristics; declared rows carry no disclosure. Cash-flow
rows are already statement-signed by the cash-flow model; never re-invert them.
A ledger may rename its roots (`option "name_income" "Revenus"`):
`cash-flow/lib/account-roots.ts` gives the five interval reads the ledger's own
root names (the producer reads `accountName` as a prefix) and lets the model
and the overview Sankey read a renamed root as its type. Never hardcode the
English root names in a query or classifier.
Apply the same multi-unit management-schedule rules as the other statements.

Only a transaction with a posting to a cash or cash-equivalent account is cash
activity: a purchase charged wholly to a card moves no cash, though its legs
balance and would otherwise read as equal operating and financing flows. The
page and loader first read every account the ledger defines
(`GetLedgerCashFlowAccounts`, unfiltered). `cashAccountMembership` resolves
the cash set by the same declared, ancestor and name rules as the closing
balances, and `cashActivityFilter` narrows the reader's filter to
`(filter) any(account:"^A$", …)` for the five interval reads only. The closing
balances keep the reader's filter. Until membership is known there is no
activity read, never an unfiltered one; an empty cash set matches no
transaction (w4/m56). A ledger that has accounts but an empty cash set gets
its own empty state, not `page.cashFlow.noData`: it says no account counts as
cash, cites `CASH_ACCOUNT_NAMES` (`config.ts`, kept in step with the patterns)
under the ledger's own assets root, and gives the `cash-flow-role: "cash"`
remedy, as `bea report cash-flow` does (w1/321). Eligibility is per transaction: one that mixes cash and
noncash legs (a paycheck with a 401k deferral, a purchase split between cash
and a card) still reports its noncash legs at full value, which only
per-posting data could separate.

Interval totals are **direct postings per exact account**, not parent rollups.
`cash-flow/lib/model.ts` must count every returned account key once — a parent
with its own activity (for example `Expenses:Taxes:…:Federal` in USD beside
`:PreTax401k` in IRAUSD) is legitimate and must not be dropped because a child
key exists. `statement-tree.ts` keeps that parent's own amount on `balance` and
sets `balanceChildren` to own + descendants exactly once so the hierarchy table
and exports stay aligned with the period net change.

## Hierarchy List Tables

`balance-sheet/hierarchy-list.tsx` (wrapped by `hierarchy-list-card.tsx`) is
the shared tree table for every statement page. It renders a native
`<table>` with Account / primary-currency / Other column headers, account
row headers (`scope="row"`), and amount cells — so assistive technology can
navigate by row and column. Each card/Trial Balance heading labels its table
via `aria-labelledby`. A ledger account or one of its ancestors links to its
account report. Generated equity rows without an account report show plain
labels. Put synthetic titles and totals in the `summaryRows` prop as plain
rows below the details, in the same order as the exports. Collapsed
descendants leave the accessibility tree entirely. The cash-flow page builds
its real-account forests in `cash-flow/lib/statement-tree.ts` and labels its
summary rows with the shared `cashFlowSummaryLabelKey` keys from
`export/presentation.ts`.

## Shared report components

`reports/components/` holds pieces every statement page shares.
`collapsible-charts-section.tsx` owns the chart show/hide region: it pairs
`ChartsToggleButton` (which carries `aria-expanded` and `aria-controls`) with
the collapsing wrapper, and it is the only place that should implement that
collapse. The wrapper sets `inert` the moment the section collapses and defers
`hidden` until `transitionend`, so the grid-row animation still plays while the
collapsed content leaves the tab order immediately. `use-charts-visibility.ts`
holds the cookie-backed state and the section id (`<reportKey>-charts`); it
lives apart from the components because `react-refresh/only-export-components`
forbids exporting a hook beside them. `report-chart-frame.tsx` owns the shell
every statement chart renders (legend-aware canvas plus the reader's period
data), and `report-chart-option.ts` beside it owns the framed ECharts option
the shell takes; a chart keeps only its own series, tooltip and period data so
the frame can never drift between Cash Flow and Income Statement copies.

## Chart Library

All charts use **ECharts 6+**. Chart options are constructed in component files, not in separate config files.

## Data Transformation Pipeline (Overview Example)

```
GraphQL hierarchy data
  → account-categorizer.ts (classify accounts)
  → sankey-data-transformer.ts (build nodes/links)
  → sankey-colors.ts (assign colors)
  → ECharts Sankey component
```

### Overview chart units

The overview charts add their own parts together — a Sankey into node totals,
the centre and Savings; a pie into the denominator behind every percentage — so
each can only be truthful in **one** unit. A ledger balance is a map like
`{ USD: 386.22, VACHR: 25 }`, and those numbers are not commensurable: no price
was supplied, so adding them yields neither a dollar total nor a conversion.

`overview/lib/unit-amounts.ts` is the one unit model. Amounts travel as
`UnitAmounts` (`unit → amount`, the ledger's decimal string, summed exactly
with `sumDecimalNumbers`). Chart text — tooltips, Breakdown, Period data,
Flows, and the computed Other, Net and Savings — formats that decimal with its
source digits; only geometry, ordering and shares use `Number(amount)`, since a
double reads 9007199254740993 as …992 and 4.00995 BTC as 4.01 (w4/m53).
`chooseDisplayUnit` picks the unit the most
accounts use (ties by magnitude, then alphabetically, so the choice is stable
across renders), and the chart renders that unit alone and names the omitted
ones through `page.overview.chartUnitScope`. Both `sankey-data-transformer.ts`
and `buildDistributionData` go through it — never re-derive a unit with
`balance["USD"] ?? Object.values(balance)[0]`, which silently relabels MUSD or
EUR as USD and adds vacation hours to dollars.

Two aggregation rules go with it. An account's own `balance` counts at every
level: the producer stores direct postings there and rolls them into each
ancestor's `balanceChildren`, so reading it as you descend double-counts
nothing, while summing only children drops a parent's real money. And every
descendant resolves its **own** cash-flow role — a `Cash` or `Checking` leaf
must not reach the investing bucket because its parent did.

Everything entering the Sankey hub also leaves it. An account flows on its own
side by the sign of its period total, so a refunded expense, clawed-back
income, a sold investment or new borrowing crosses the hub under its own name
instead of being dropped (unlike mobile's grouped Refunds/Clawbacks nodes, so
a reader can still see which account it was). The remainder is `Savings` when
positive, or a `Shortfall` source of the exact gap when the period spent more
than came in.
These synthetic nodes (`CASH_FLOW_NODE`, `SAVINGS_NODE`, `SHORTFALL_NODE`)
keep stable identities for links and colors. `cash-flow-sankey.tsx` passes
each as the ECharts node `id` and shows its translated label in the diagram,
tooltips and Flows (w4/m54).

The Sankey categorizer resolves accounts through the shared
`cash-flow/lib/role-resolver.ts` (a declared `cash-flow-role` wins for
non-`Income`/`Equity` roots; `Income` stays the source side and `Equity`
stays excluded). A ledger's own root names (`option "name_income"
"Revenus"`) are read off each hierarchy tree's root account and categorized
as their type, so renamed roots draw the same flows as the English ones. Account `open`-directive metadata is the `meta` field of
`getLedgerAccountDirectives`: the cash-flow page reads it from its own query,
while the overview fetches a `{ account meta }` projection separately
(`GetLedgerAccountMeta` through `overview/hooks/use-account-meta.ts`) so a
failure degrades the Sankey to heuristics instead of failing the page. While
that query is pending the hook reports it and the Sankey shows a pending state
rather than the heuristic layout — declared roles are authoritative and must
never be pre-empted by provisional output.

## Route Loaders

Report directories with `loader.ts` use TanStack Router loaders for SSR-safe data fetching. Keep query/filter resolution in those loaders and rendering in report content/components.

While a route loader or Apollo report read is in flight, do not present retained
`previousData` under newly selected conversion/interval/filter metadata. The
ledger layout shows an accessible pending state when the route, ledger, or shared
filter scope changes. Same-page list and query URL edits preserve the mounted
page and its input focus and in-flight work. Statement pages use
`selectSettledReportData` so export and print only see a coherent completed result.
Because that pending branch replaces the report content component, view state the
reader chose — which chart a statement page is showing — belongs to the page, not
the content. Pass it down as `selectedTab`/`onSelectedTabChange`, alongside
`conversion` and `timeInterval`, so an uncached interval or conversion regroups
the selected chart instead of resetting which chart the reader is looking at.
The selected chart and grouping interval are page-scoped URL params (`?view=`,
`?interval=`) read through `useUrlView`, because a shared scope edit unmounts
the page itself at the layout boundary. The default (Monthly) stays out of the
URL and an unknown value falls back to it; `reportIntervalLoaderDeps`
(`common/lib/navigation/report-interval.ts`) passes the same interval to the
statement loaders so the server read matches the page query.
`fiscal_year` and `fiscal_quarter` exist only where the ledger's
`fiscal-year-end` makes them (`availableChartIntervals` in
`common/lib/fava-options/fiscal-year.ts`, Fava 1.31's rule; the API refuses
them elsewhere). The selector, `useReportInterval` and `loaderReportInterval`
all read that one list, so a stale `?interval=fiscal_year` reads Monthly, and
the charts label fiscal buckets `FY2026` / `FY2026-Q1` from the same option
(`useFiscalYearEnd`, w31/223).
The units a reader turns on in a chart legend are the same kind of view state:
`useLegendSelection` (`lib/legend-selection.ts`) keeps them across the chart's
own data updates (`LineChart` and the Cash Flow and Income Statement bar
charts), and a page whose pending branch unmounts it holds them through
`legendSelection` and `onLegendSelectionChange` (Balance Sheet, Income
Statement and Cash Flow per view; Account Balance and Changes Over Time).
`legendSelectionFor` reconciles a kept choice with the units a new
read has. Memoize the option the hook is given on the chart's inputs — the
translated strings, never `t`, which is new on every render.

Shared ledger filters (`account`, `filter`, `time`) are validated on the ledger parent route and retained across same-ledger navigation (sidebar, Related Pages) via `retainSearchParams`. Report loaders read them from `loaderDeps` so SSR and client requests match the destination URL. Filter edits use replace navigation; Clear all removes the shared filters. On Journal, a genuine shared-filter edit also clears `offset` in that same navigation; explicit links, reloads, history, and unchanged filters preserve their requested page. Ledger switches clear shared filters unless the destination URL supplies new values. Journal action/directive, BQL `query`, and file-edit params are not propagated to unrelated pages.

On the account detail page, the chart already sends the shared `account` filter
as GraphQL `account` alongside route `accountName`. The account journal must
send that same shared filter as `query.filterAccount` (ledger HTTP
`filter_account`) while keeping `query.account` as the route target. Do not
overload the target field — without `filterAccount`, a Statistics drill-down
that retains `?account=` shows an unfiltered journal beside a filtered chart.

Await only primary content. On the initial server render of a currently public
overview, the authored README is primary explanatory content: after resolving
ledger access, `loadPublicReadme` gives that read a one-second deadline alongside
the report work. Its settled, ledger/path-scoped snapshot owns both server and
first client rendering. The file query uses `no-cache` and writes the request
cache only on timely success, so even an uncancelled late response cannot race
the router's single cache extraction. Keep that handoff when changing hydration.

A report loader stops once the reader leaves (w3-routine/680). Start each of its
read stages through `whileOnPage(abortController.signal, …)`
(`lib/loader-abort.ts`), or call `assertStillOnPage` before reads it starts
directly: a read that depends on an earlier one (Cash Flow's activity read
after membership, a statement read after a fiscal year, Overview's month
balances) never starts after the router aborts the signal, and the loader
settles at once with an `AbortError`, which the router takes as a cancelled
load. Reads already in flight finish into the cache instead of being
cancelled: Apollo shares one request among identical callers, so cancelling
it would fail whoever joined it.

Private-ledger README cards, account metadata, and sidebar counts remain optional.
They own their queries and honest pending states; a loader may start them in the
browser with `prefetchOptionalQuery` from `common/apollo/prefetch.ts` but must not
wait for them or start them during SSR. Client navigation also keeps README
nonblocking. Failed or timed-out public README reads recover after hydration
without delaying the report indefinitely. Measurement method and the historical
performance tradeoff: `docs/performance-route-loading.md`.

## Locales

15 language files in `locales/` — shared across all sub-reports. Export strings
live in `export/locales/` and are composed into these report locale bundles.
