# w6 · m13 — Help readers fix a refused BQL query

**Worker:** worker1 **Goal:** A reader can fix a refused query from the error message and rerun it. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Explain the thirteen existing BQL refusals — **DONE** | 80m | — |
| [t002](./done/t002.md) | Identify unclosed and typographic quotes in the ledger service — **DONE** | 50m | — |
| [t003](./done/t003.md) | Localize quote errors with the correct character position — **DONE** | 30m | t002 |
| [t004](./done/t004.md) | Verify refusal recovery after deployment — **DONE** | 20m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t002, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 15m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 30m | t005 |
| [t008](./done/t008.md) | Closeout — **DONE** | 10m | t004, t007 |

## Definition of done

- Each of the 13 recorded refusals has a specific, localized explanation in Query.
- Unclosed and typographic quotes point to the actual quote with a correction. Legitimate punctuation and existing parser diagnostics still work.
- The shared quote diagnostics reach REST, GraphQL and MCP. English and German are checked on the deployed dashboard, with Unicode positions covered by regression tests.

## Source + Goal linkage

- **Source:** December 8 w6 brainstorm item 1, routed by the user via /pmx. Promotes [w5/1513](./source-w5-1513.md) and [w5/1456](./source-w5-1456.md).
- **Evidence:** December 5–7 dashboard QA reproduced thirteen generic refusals and misleading positions for an unclosed or typographic quote.
- **Goal linkage:** A1 and A2. A person or agent learning BQL can edit the query after a refusal and get an answer.
- **Expected outcome:** A reader can fix one of the recorded queries from the diagnostic and rerun it without checking another tool.
- **Why now:** The existing Unicode position correction landed in `0b46485d5` under w5/1436 and awaits its own production check. Reuse that implementation for the remaining quote diagnostics. Adoption surface applies because query feedback changes for people and agents.


## Deployment and production verification

Production verification began after the ledger service and dashboard changes from `95d3ab3d7` were deployed on December 9.


### Production readback, 2026-12-09

The deployed dashboard bundle `main-DsQ1_c9E.js` uses Query chunk `ledger._ledgerOwner._ledgerName.query-COdgPrzd.js`. On the public example, all thirteen refusals produced their documented `BAD_USER_INPUT` responses. The hosted Query page showed specific feedback for twelve of thirteen in both English and German, including all four request limits. All six quote probes and eight correction or parser controls passed in both languages. REST, GraphQL, and MCP returned matching quote code points and byte positions for three read-only cases, including a quote after Japanese text.

Integer overflow initially showed the generic hint. The ledger diagnostic includes the arithmetic expression immediately before “overflows the maximum.” Commit `c7e3f59c1` matches that shape, and the regression uses the exact live diagnostic. The assertion failed before the correction and passed afterward. A local production dashboard build running against the live API showed the correction in both English and German. Dashboard formatting, lint, build and all 11,304 tests passed.

The follow-up production deployment served Query chunk `ledger._ledgerOwner._ledgerName.query-CaKR6S-G.js` with the overflow matcher from `c7e3f59c1`. Playwright verified the specific hint in English and German on the public example ledger. In both languages, the query was edited in place to use smaller numbers and the Execute action returned `101`. This completed the final refusal check and the milestone's production acceptance.
