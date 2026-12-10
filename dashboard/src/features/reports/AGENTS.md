# Reports

Rules for the report pages and statement exports that their tests cannot check.

- Statement exports (`export/`) reuse the page's already-filtered hierarchies and never refetch; generic escaping and download code lives in `common/lib/export/`.
- Label the statement action **Export**, not **Download**; reserve Download for existing files.
- Exports are unaudited management statements. Printed signs follow statement presentation (income, liabilities, equity and net profit inverted from ledger credit signs); CSV keeps raw and display amounts.
- Never hardcode English root names (`Income`, `Expenses`, …) in a query or classifier; a ledger may rename them, so resolve through `cash-flow/lib/account-roots.ts`.
- Sum each node's own `balance` at every level, never a parent's `balanceChildren` (it counts each sub-account again); decide cash per account with `cashMembership`, on the Cash Flow page and Overview's diagram alike.
- Never render retained `previousData` under a new filter, interval or conversion. Statement pages use `isPendingReportRead` and `selectSettledReportData` to keep the current scope's data visible during a same-variable refetch.
- View state (chart tab, interval) belongs to the page as `?view=`/`?interval=` via `useUrlView`, not to content components.
- Keep legend selections with `useLegendSelection`; memoize chart options on translated strings, never on `t`.
- The account journal sends the shared account filter as `query.filterAccount`; `query.account` stays the route target.
- A report loader stops once the reader leaves: start each dependent read through `whileOnPage(abortController.signal, …)` (`lib/loader-abort.ts`) or call `assertStillOnPage` before it; let reads already in flight finish, since Apollo shares them among callers.
- Loaders await only primary content; read `dashboard/docs/performance-route-loading.md` before changing what a loader awaits or prefetches.
