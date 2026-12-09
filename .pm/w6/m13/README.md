# w6 · m13 — Help readers fix a refused BQL query

**Worker:** worker1 **Goal:** A reader can fix a refused query from the error message and rerun it. **Status:** todo

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./t001.md) | Explain the thirteen existing BQL refusals | 80m | — |
| [t002](./t002.md) | Identify unclosed and typographic quotes in the ledger service | 50m | — |
| [t003](./t003.md) | Localize quote errors with the correct character position | 30m | t002 |
| [t004](./t004.md) | Verify refusal recovery after deployment | 20m | t001, t002, t003 |
| [t005](./t005.md) | Adoption surface | 15m | t001, t002, t003 |
| [t006](./t006.md) | Simplify | 15m | t005 |
| [t007](./t007.md) | Test coverage | 30m | t005 |
| [t008](./t008.md) | Closeout | 10m | t004, t007 |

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
