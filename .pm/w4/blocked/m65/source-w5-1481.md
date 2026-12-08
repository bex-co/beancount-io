# Smart Import reads only `YYYY-MM-DD` dates: a bank CSV dated `08/25/2026`, `25/08/2026`, `25.08.2026`, `2026/08/25` or `2026-8-3` opens in Preview with every row "Invalid date format. Expected YYYY-MM-DD" and 0 Valid, and no way forward but retyping each date; `bea import --csv auto` reads all of them

**Severity:** minor. Nothing wrong is saved, but the free CSV path is closed to most bank exports: US banks commonly write `MM/DD/YYYY`, many European banks `DD.MM.YYYY` or `DD/MM/YYYY`. **Owner:** `dashboard` (`features/importer`, client only, no API change). **Estimate:** 45–60 minutes including tests and the strings in 15 locales. **A2:** importing a bank statement is one of the first things a newcomer does. The file has the four columns the page asks for and its amounts read fine; only the date spelling differs, and the page offers neither a date-order choice nor AI parsing (a recognized header keeps the file in Preview, w4/961), so the reader must edit every row's date by hand.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-06 (00:30–01:10 UTC on December 7) against `https://beancount.io`, production entry chunk `main-ieMZqlva.js`, import chunk `ledger._ledgerOwner._ledgerName.import-jkeDmMFz.js`, local HEAD `e15e829c5`. Isolated headless Chromium (Playwright MCP, `--headless --isolated`), 1440×1000, en-US, UTC, signed in as the QA owner on its designated disposable ledger `<qa-owner>/mcp-agent-eval`. Upload and Preview only: every GraphQL mutation and every other non-GET request was aborted in the browser, nothing was imported and no AI call was made. Each file ran on a fresh page load.

**Not deployment lag.** The served import chunk holds the same `^\d{4}-\d{2}-\d{2}$` check as `main`, and no importer code has changed since the deployed build.

## Repro

Open `/ledger/<owner>/<ledger>/import?lang=en` and choose each file with **Browse files**. Every file has the header `Date,Payee,Description,Amount` (the semicolon file `Date;Payee;Description;Amount`).

| Rows | Smart Import Preview |
| --- | --- |
| `2026-08-02,qa-20261206 Shop,Lunch,-12.50` / `2026-08-03,qa-20261206 Employer,Salary,2000.00` (control) | **2 Valid**, dates 8/2/2026 and 8/3/2026, amounts −12.50 and 2000.00 |
| `08/02/2026,…,-12.50` / `08/25/2026,…,2000.00` (month first) | **0 Valid · 2 Errors**, each date cell "Invalid date format. Expected YYYY-MM-DD" |
| `02/08/2026,…,-12.50` / `25/08/2026,…,2000.00` (day first) | the same |
| `02.08.2026;…;-12,50` (EU) | **0 Valid · 1 Error**, the same message; the comma decimal is read correctly |
| `2026/08/02,…,-12.50` / `2026-8-3,…,-2.75` | **0 Valid · 2 Errors**, the same message |

Below the table the page says "Validation Errors Found · Some rows have validation errors. Please fix them before proceeding, or they will be skipped during import." There is no **Parse with AI** offer and no date-order control. Each non-ISO file was repeated on a second fresh load with the same result.

In the day-first and month-first files, the `25` decides the order for the whole column, and the CLI uses exactly that evidence: `bea import --csv auto` tries `%Y-%m-%d`, `%Y/%m/%d`, `%m/%d/%Y`, `%d/%m/%Y`, `%m/%d/%y`, `%d/%m/%y`, `%m-%d-%Y`, `%d-%m-%Y`, `%d.%m.%Y`, `%d %b %Y`, `%b %d, %Y` and `%Y%m%d` (`cli/src/cli/csv_mapper.py:435-448`), decides day-first or month-first from the column (`date_order`, `:1133`), and refuses a column that mixes them with the row named.

## Cause

- `dashboard/src/features/importer/utils/csv-validator.ts:11-12`: `isValidDateFormat` accepts only `/^\d{4}-\d{2}-\d{2}$/`, and `parseDate` (`:41-67`) refuses anything else with "Invalid date format. Expected YYYY-MM-DD".
- `buildParsedRow` (`:462`) checks each cell on its own, so nothing reads the column for the order a `25` proves, as `resolveDecimalConvention` already does for amounts (w0/007).
- `utils/row-edit-schema.ts:36` uses the same `parseDate`, so the only repair is retyping each date as `YYYY-MM-DD`.
- `importer.upload.csvFormatHint` documents "Date (YYYY-MM-DD)", which is why w2/106 kept the format message for `09/07/2026`; it was never a choice made against bank exports.

## Fix

1. Read the date column as a whole, the way amounts are read: accept `YYYY-MM-DD` and `YYYY/MM/DD` with one- or two-digit month and day, `MM/DD/YYYY` and `DD/MM/YYYY` (also with `-` or `.`), and the two-digit-year forms the CLI accepts. Normalize every accepted cell to `YYYY-MM-DD` in the row, so Configure, the duplicate check and the write see canonical dates.
2. Decide day-first or month-first from the column: a day over 12 in either position decides it. When every row is ambiguous (no day over 12), use the app language's date order (the pattern `date-picker-utils.ts` already derives, w3-routine/m42), and say in the Preview which order was used, with a control to switch it.
3. Refuse a column whose rows prove both orders, or a cell no accepted form reads, with a row error that names the value, as today.
4. Update `importer.upload.csvFormatHint` in all 15 locales to say which date forms are read.

## Done when

- The month-first, day-first, `DD.MM.YYYY` and `2026/08/02` / `2026-8-3` files above reach Preview with every row valid, showing 8/2/2026, 8/25/2026 (or 8/3/2026) and the same amounts as the control, on a fresh load at 1440×1000, with no AI call; **Continue to Configure** carries `2026-08-02` and `2026-08-25` forward.
- An all-ambiguous file (`03/04/2026`) is read in the app language's order, the Preview names that order, and switching it changes the dates shown.
- A column mixing `25/08/2026` and `08/25/2026` is refused with a row error naming the value.
- Vitest covers each case in `csv-validator` and `use-csv-parser`, and the tests fail on the current code. `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

`parseDate` and `isValidDateFormat` are used by `buildParsedRow`, `detectHeaderRow` (`csv-validator.ts:564`, a first field that is already a date marks a headerless file) and `row-edit-schema.ts`. A change to the accepted forms must keep a headerless file's first row read as data. The AI path (PDF, OFX, images) returns ISO dates from the server and is not affected. Mobile has no CSV import.

## Dedupe

Searched `.pm/**` (open, `done/`, `blocked/`) for "Expected YYYY-MM-DD", "Invalid date format", `isValidDateFormat`, `parseDate`, `csvFormatHint`, `MM/DD`, `DD/MM`, day-first, month-first and date order. [w2/106](../../../w2/done/106.md) (done) split impossible dates from format errors and kept the format message for non-ISO cells. [w3-routine/m42](../../../w3-routine/done/m42/README.md) (done) made typed dates follow the app language, outside the importer. [w3-routine/190](../../../w3-routine/done/190.md) (done) is Configure's display of stored ISO dates. [w4/176](../../done/176.md), [w1/379](../../../w1/done/379.md) and [w5/1087](../../../w5/done/1087.md) are the CLI's day-first detection. [w0/007](../../../w0/done/007.md) (done) brought the CLI's amount spellings to Smart Import, and [w5/1446](source-w5-1446.md) covers extra columns; neither covers dates.

## Unverified

The Configure and Finish steps for converted dates (nothing can pass Preview today). Two-digit years and `25 Aug 2026` were not tried in the browser.
