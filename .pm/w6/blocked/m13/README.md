# w6 · m13 — Help readers fix a refused BQL query

**Worker:** worker1 **Goal:** A reader can fix a refused query from the error message and rerun it. **Status:** blocked (t004 and t008 await production verification)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Explain the thirteen existing BQL refusals — **DONE** | 80m | — |
| [t002](./done/t002.md) | Identify unclosed and typographic quotes in the ledger service — **DONE** | 50m | — |
| [t003](./done/t003.md) | Localize quote errors with the correct character position — **DONE** | 30m | t002 |
| [t004](./t004.md) | Verify refusal recovery after deployment — **blocked** | 20m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t002, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 15m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 30m | t005 |
| [t008](./t008.md) | Closeout — **blocked** | 10m | t004, t007 |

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


## Blocked

**Blocked 2026-12-08.** The code and regression coverage are in the commit carrying this milestone update. Production verification in t004 and the dependent closeout in t008 await deployment.

**Unblock:** The production owner deploys the ledger service and dashboard from `main` including this commit. Then repeat the source cases in the hosted Query page in English and German and confirm that REST, GraphQL and MCP forward the quote diagnostic. Record t004's result and close t008.


### Production readback, 2026-12-09

The deployed dashboard bundle `main-DsQ1_c9E.js` uses Query chunk `ledger._ledgerOwner._ledgerName.query-COdgPrzd.js`. On the public example, all thirteen refusals produced their documented `BAD_USER_INPUT` responses. The hosted Query page showed specific feedback for twelve of thirteen in both English and German, including all four request limits. All six quote probes and eight correction or parser controls passed in both languages. REST, GraphQL, and MCP returned matching quote code points and byte positions for three read-only cases, including a quote after Japanese text.

Integer overflow still showed the generic hint. The actual ledger diagnostic includes the arithmetic expression immediately before “overflows the maximum.” The fix accompanying this update matches that shape, and the new regression uses the exact live diagnostic. The assertion failed before the correction and passed afterward. A local production dashboard build running against the live API showed the correction in both English and German. Dashboard formatting, lint, build and all 11,304 tests passed.

**Unblock:** The production owner deploys the dashboard containing this update. Then repeat the integer-overflow query in English and German and confirm the message recommends reducing the magnitude or splitting the calculation. The 2026-12-09 readback covers the other cases. Record t004 and close t008 after that last result is observed.
