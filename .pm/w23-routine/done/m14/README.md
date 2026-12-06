# w23-routine · m14 — Render NULL cells honestly in BQL results

**Worker:** worker1 **Goal:** NULL cells render as null with their natural dtype on every surface; strict-vs-lenient NULL builtins triaged **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Reproduce + map the NULL rendering gaps — **DONE** | 30m | — |
| t002 | Null-cell rendering end to end — **DONE** | 60m | t001 |
| t003 | Dtype propagation for null/empty columns — **DONE** | 45m | t002 |
| t004 | Strict-camp verdicts, adapt or upstream-file — **DONE** | 45m | t003 |
| t005 | Adoption surface — **DONE** | 20m | t004 |
| t006 | Simplify — **DONE** | 30m | t005 |
| t007 | Test coverage — **DONE** | 45m | t005 |
| t008 | Closeout — **DONE** | 15m | t006, t007 |

## Definition of done

- NULL cells render as null (not `""`) with the expression's natural dtype on REST and MCP text + structured — GraphQL and the dashboard keep `""` by the owner's w23-routine/075 option (b1) decision of 2026-10-28; empty-set non-`count` aggregates read NULL with a numeric dtype.
- The one-row-vs-zero-row empty-aggregate split stays with `w23-routine/blocked/022`; this milestone owns cell content only.
- Every strict-camp builtin (`substr`/`subst`/`date`/`weekday`) is adapted or upstream-filed with its rationale recorded; no strict/lenient inconsistency left untriaged.
- Package gates green in every touched package.

## Source + Goal linkage

- **Source:** promoted from `w23-routine/122` (inbox note): production probes 2026-10-26 show every non-`count` aggregate over an empty filter returning a `str`-typed `""`, every NULL cast mistyped `str`, and a strict/lenient split across NULL builtins no single rule predicts. Root causes in our shell: `toShellCell` coerces null to `""` (`ledger-shell-mappers.ts`) and the dtype classifier falls back to `str` for all-null columns.
- **Goal linkage:** A1 (agent-native accounting) — agents summing filtered postings get `""`/`str` instead of NULL/numeric, breaking numeric downstream code; honest nulls keep agent pipelines typed.
- **Expected outcome:** an agent can filter, aggregate, and group without defending against empty strings where NULLs belong, on every surface.
- **Why now:** w23-routine/122's six probe iterations map the whole defect space at once (value, dtype, strictness); fixing the value without the dtype (or vice versa) would leave half the probes red. Adoption surface included — the milestone ships agent-facing query rendering.

## Unblocked

- **t002** (2026-10-28): the owner chose w23-routine/075 option (b1) — `null` on REST and MCP structured results, `""` kept on GraphQL `queryShell`. t002 is `todo`; t003–t008 follow in `depends_on` order. (Earlier block, 2026-10-27: null-cell rendering was a published-contract change the owner had not approved.)
