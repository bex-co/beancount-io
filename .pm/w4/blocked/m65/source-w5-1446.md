# Smart Import refuses a bank CSV that has Date, Payee, Description and Amount plus any other column (a `Balance` column, or the empty column a trailing `;` or `,` makes), and only offers to read it with paid AI, under "Smart Import reads CSV files with Date, Payee, Description and Amount columns for free"; `bea import --csv auto` reads the same files

**Severity:** minor. Nothing wrong is saved, but a common bank export cannot be imported for free, and the page hides why. **Owner:** `dashboard` (client only, no API change). **Estimate:** 30–45 minutes including tests and the reason string in 15 locales. **A2:** importing a bank statement is one of the first things a newcomer does. Bank exports often carry a running `Balance` column, and many European exports end every line with `;`. The page tells the reader the file needs the four columns it already has, and offers to spend AI tokens on it.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-05 against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, local HEAD `63a63f882`. Isolated headless Chromium, English, 1440×1000 and 390×844, signed in as the QA owner on its disposable synthetic ledger `<qa-owner>/mcp-agent-eval`. Upload and Preview only: every GraphQL mutation and any AI call was blocked in the browser, nothing was imported and **Parse with AI** was never pressed. Each file ran on a fresh page load. Not deployment lag: the served chunk `ledger._ledgerOwner._ledgerName.import-YkOO8J2M.js` holds the same header check (`t.length===4`, the `Unsupported CSV columns…` constant) and the same `ai-offer` branch as `main`.

## Repro

1. Open `/ledger/<owner>/<ledger>/import` and choose each file below with **Browse files**.

| File | Smart Import shows | `bea import <file> --csv auto --account Assets:Bank` (0.5.0) |
| --- | --- | --- |
| `Date,Payee,Description,Amount` (control) with `2026-08-02,qa-Shop,Lunch,-12.50` and `2026-08-03,qa-Employer,Salary,2000.00` | Preview, **2 Valid** | 2 ready |
| The same with a fifth column `Balance` (`…,-12.50,987.50`) | **We couldn't read this CSV's columns** · "Smart Import reads CSV files with Date, Payee, Description and Amount columns for free. This file can be read with AI instead, which uses your AI tokens." · **Parse with AI (uses AI tokens)** | 2 ready (maps date, payee, narration and amount by name, ignores `Balance`) |
| The control with a trailing comma on every line (`Date,Payee,Description,Amount,` / `…,-12.50,`) | the same AI offer | 2 ready |
| `Date;Payee;Description;Amount;` with `2026-08-02;qa-Shop;Lunch;-12,50;` (EU export) | the same AI offer | 2 ready, −12.50 and −30.00 |
| The control with an unterminated quote in row 1 (`…,"Lunch,-12.50`) | the same AI offer | (not compared) |

The same at 390×844. The four-column control and a semicolon, BOM, quoted-newline file without the trailing `;` all reach Preview, so the delimiter, the BOM and the comma decimals are not the cause.

**Expected:** a header that names Date, Payee, Description (or Narration) and Amount once each is read by those names. A column with a blank header and only blank cells (a trailing delimiter) is dropped. Another column that does not change what a row posts (`Balance`) is ignored, as the CLI ignores it. A column that would change the posting (a currency, a Debit/Credit direction, a second amount) stays refused, with a reason that names it. Whenever the client still cannot read a CSV, the offer says why (the reason the parser already computed), next to **Upload Different File**, so the reader can fix the file instead of paying for AI.

## Cause

- `utils/csv-validator.ts:600-602`: `detectHeaderRow` marks a header `supported` only when it has exactly four columns (`fields.length === REQUIRED_FIELDS.length`).
- `hooks/use-csv-parser.ts:260-261`: a recognized but unsupported header becomes one `fileLevelFailure("Unsupported CSV columns. Expected exactly Date, Payee, Description (or Narration), and Amount — in any order.")`. For a trailing delimiter the header is never even recognized: `detectDelimiter` (`:52-65`) finds no delimiter that gives four columns, falls back to `,`, and every record is one column.
- `hooks/use-multi-stage-parser.ts:64-81`: a result with `validCount` 0 and no `blockLlmFallback` goes to the `ai-offer` stage. The parse result, and with it the file-level reason, is thrown away. `components/steps/upload/ai-parse-offer.tsx` shows only the generic `importer.aiOffer.*` text.

The four-column rule came from w3-routine/118 (`008aca684`), when an unreadable file fell through to AI on its own. w3-routine/643 made AI an explicit, paid choice, so the rule now costs the reader the free path. The CLI's mapper (`cli/src/bea_engine/csv_mapper.py`) maps by name and refuses only columns that change the posting (it refuses a DEBIT/CREDIT `Type` column with a named reason).

## Fix

1. In `detectHeaderRow`, when Date, Payee, Description/Narration and Amount are each named once, report `supported` and keep the other columns as `null`. Read rows by name (`readRecordFields` already does), and accept a record whose width equals the header's in `isValidRowFormat` and in the `recognizedLayout` check.
2. Refuse, with a reason naming the column, a header whose extra column is a currency, a debit/credit direction or another amount (the CLI's synonyms: `_DIRECTION_HEADERS` and the `debit`, `credit` and `currency` lists at `csv_mapper.py:807-820`), since ignoring it would post a row wrongly.
3. Treat a trailing column with a blank name and only blank cells as absent, and let `detectDelimiter` count a header that splits into four named columns plus a blank last one.
4. Pass the parser's file-level reason to `AiParseOffer` and show it, localized, above the two buttons.

## Done when

- The `Balance`, trailing-comma and trailing-semicolon files above reach Preview with 2 Valid rows and the amounts −12.50 and 2000.00 (or −12.50 and −30.00), on a fresh load at 1440×1000 and 390×844, with no AI call.
- A header with an extra `Currency` or `Type` column is not read silently: the offer names the column and says why.
- The unterminated-quote file's offer says which record is malformed.
- Vitest covers each case in `use-csv-parser` and the offer's reason. The tests fail on the current code.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

`detectHeaderRow` and `isValidRowFormat` have one caller each outside tests, in `use-csv-parser.ts`. Nothing in `mobile/` parses CSV. The AI offer is shown only for CSV files. Smart Import's other formats (PDF, OFX, images) go to the server parser and are not affected.

## Dedupe

Searched `.pm/**` (open, `done/`, `blocked/`) for `Unsupported CSV columns`, "exactly Date, Payee", extra, fifth and `Balance` column, trailing delimiter, semicolon and comma, `sep=`, "couldn't read this CSV", `ai-offer` and "Parse with AI". [w3-routine/118](../../../w3-routine/done/118.md) (done) introduced the four-column rule. [w3-routine/643](../../../w3-routine/done/643.md) (done) added the offer and asked it to "show why", which it does not do for these files. [w4/311](../../done/311.md) (done) fixed delimiter detection after blank lines, and [w4/961](../../done/961.md) (done) keeps recognized four-column files in Preview. [w5/758](../../../w5/done/758.md) (done) is the CLI's preamble and `sep=;` handling. Nothing open covers extra or blank columns.

## Unverified

The AI parse result for these files (it spends AI tokens). An Excel `sep=;` first line also gets the offer; it is not part of this fix (the CLI needs `skip=1` for it too).
