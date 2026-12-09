# A query with an unclosed string is blamed on the wrong token: `SELECT date, narration WHERE payee = "ACME` says "Syntax error near “=” at character 36", and `SELECT "unclosed` says "near “SELECT” at character 1". Neither names the quote that never closes

**Severity:** minor. Nothing runs or changes, but the message sends the reader to a part of the query that is correct. **Owner:** `backend-cluster/ledger` (the refusal, which every surface returns) and `dashboard` (`features/bql/lib/query-error.ts`, the localized message). Land them as separate commits. **Estimate:** 45–60 minutes including tests. **A1/A2:** a newcomer pasting a query from a guide, or an agent building one through MCP `query` or REST, who drops one closing quote is told the `=` or the `SELECT` is wrong. Fava 1.31 says only "Query parse error: syntax error.", which is vaguer but does not point anywhere wrong.

**Found by:** `/loopx w3-routine` routine `dashboard-qa` (`/qa-find-bugs-dashboard w5 LAND=1`) on 2026-12-05 (PT) against `https://beancount.io`, production entry chunk `main-Dw0TwE7V.js`, local HEAD `f837b5e53`. Isolated headless Chromium (Playwright MCP), fresh contexts, 1440×1000 and 390×844, en-US. QA owner, read-only queries on its synthetic ledger `<qa-owner>/mcp-agent-eval`; any ledger gives the same answers, since the query never reaches the data.

## Repro

1. Open `/ledger/<owner>/<ledger>/query`, type `SELECT date, narration WHERE payee = "ACME` (or paste it; typing `"` in the editor inserts the closing quote, so a dropped quote usually comes from a paste or a deletion) and press ⌘/Ctrl+Enter.
2. The new card reads "Syntax error near “=” at character 36. Check the query from that point." Character 36 is the `=`; the string that never closes starts at character 38.
3. Run `SELECT "unclosed`: "Syntax error near “SELECT” at character 1."
4. The editor keeps the text in both cases. A following valid query (`SELECT date, payee WHERE payee = "ACME CORP"`) opens its own card with 4 rows, and the error cards stay in the history below with their messages. Same at 390.

The engine's answer (GraphQL `queryShell`, `BAD_USER_INPUT`):

| Query | Message |
| --- | --- |
| `SELECT date, narration WHERE payee = "ACME` | `Invalid BQL query: syntax error at position 35: found '=' expected identifier, ' ', '\t', '\u000d', '\n', ';', or end of input` |
| `SELECT date, narration WHERE payee = 'ACME` | the same |
| `SELECT "unclosed` | `Invalid BQL query: syntax error at position 0: unexpected token 'SELECT'` |

Controls, the same run: an unknown column ("Unknown column “nosuchcol”…"), an unknown function ("There is no BQL function named “nosuchfn”…"), `SELEC date`, a trailing `AND` and an empty `GROUP BY` all name the right place.

## Cause

- rustledger 0.24.0's parser fails on the unterminated literal and reports the last token it could not fit, or position 0.
- The ledger service passes an unterminated literal through on purpose: "An unterminated string literal is likewise the engine's error to report" (`backend-cluster/ledger/src/features/ledger/service/bql-comments.ts:64`, and the same in `bql-terminator.ts:15–17`). The engine's report is the misleading one.
- The dashboard turns both forms into `bql.errors.syntaxError` with the engine's token and position (`dashboard/src/features/bql/lib/query-error.ts`). It never shows raw server text, so a clearer server message also needs a key here.

## Fix

- **Ledger:** before the engine runs, refuse a query whose string literal never closes with `BAD_USER_INPUT` naming the quote and where it starts, for example `unterminated string literal starting at position 37` (0-based, as the engine's positions are). Use the literal rule the query guards already share (`src/foundation/rustledger/bql-guard-scans.ts`) and keep the check linear in the query's length (w31-routine/379). Quotes inside block comments, and the other quote character inside a literal (`'it"s'`), do not count. Precedent for refusing before the engine with a clearer message: `date-literal-guard.ts` (w31-routine/196). REST, GraphQL and MCP return the ledger's message, so the change reaches all three.
- **Dashboard:** map that message to a new localized key, for example "The text that starts with " at character 38 is never closed. Add the closing ".", with the opening quote character and its 1-based position, in all 15 locales.

## Definition of done

- On production, steps 2 and 3 name the opening quote and its character (38 and 8). A query with a closed string and a real syntax error still gets today's message.
- Ledger unit tests for `"…` and `'…` at the end, an unclosed quote mid-query, a quote inside a block comment and a mixed-quote literal; they fail without the guard. A dashboard test maps the new message to the new key with the right position and fails without the mapping. The ledger's documented checks and dashboard `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass.

## Dedupe

Searched every board state for "unclosed", "unterminated", "closing quote", "mislocat", "position 0" and `found '='`.
- w5/1436 (open) is the same helper's position bug after a non-ASCII string, and the engine's lower-casing of an unknown first word (`SELEC` reads "near “selec”"). It does not cover unclosed strings. Change `query-error.ts` once if both land together.
- w31-routine/379 (done) made the guards' literal scans linear for an unclosed string full of `\'`. It fixed the time, not the message.
- w5/1366 (open) is `run <name>` reading "near “run” at character 1", a different cause.
- w4/182, w3-routine/402 and w3-routine/102 (done) cover comments and statement counting around quotes, not the error shown.

## Also curly quotes (extended 2026-12-07)

Extended by `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-07, on a local production build of HEAD `5d0ef1f64` against the production API. QA-owned headless Chromium 153 at 1440×1000, English and German, signed in as the QA account, read-only on the public `open_ledger/example`.

A query pasted from a blog post, a chat answer or a word processor carries typographic quotes, and they get the same wrong blame. The string is closed, but with a character BQL does not read as a quote:

| Query | Page | GraphQL `queryShell` (`BAD_USER_INPUT`) | `bea query` 0.5.0 |
| --- | --- | --- | --- |
| `SELECT date, narration WHERE payee = ‘Chichipotle’ LIMIT 1` | "Syntax error near “=” at character 36." (German: "Syntaxfehler bei „=“ an Zeichen 36.") | `syntax error at position 35: found '=' expected identifier, …` | `syntax error.` with the caret under `‘` (character 38) |
| `SELECT date WHERE narration ~ “Lunch” LIMIT 1` | "Syntax error near “~” at character 29." | `syntax error at position 28: found '~' expected identifier, …` | not run; the same shape |

The `=` and the `~` are correct. The problem is `‘` at character 38 and `“` at character 31. In the Query editor itself, typing `'` gives a straight quote, so these come from a paste.

**Fix, in addition:** the ledger's pre-engine scan that finds an unclosed straight quote should also refuse a typographic quote (`‘ ’ “ ”`, and `‚ „ « »` if cheap) outside a string literal or comment. Its message names the character and its position and says to use `'` or `"`. A curly quote inside a straight-quoted literal (`payee = 'Trader Joe’s'`) is text and stays allowed. The dashboard maps the message to its own localized key, for example "“‘” at character 38 is a typographic quote. BQL strings use ' or ".", with the character and the 1-based position as validated placeholders.

**Definition of done, in addition:** on production, the two queries above name the curly quote and its character (38 and 31). `payee = 'Trader Joe’s'` still runs. Ledger and dashboard tests hold both shapes and fail without the change.

**Dedupe:** searched every board state for "curly", "smart quote", "typographic" and `‘`. w21/401 and w21/519 (done) fold curly apostrophes in mobile search and payee suggestions, a different surface. Nothing covers BQL.
