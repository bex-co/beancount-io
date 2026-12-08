# Smart Import reads a bank CSV with lines above its header by column position: under an account preamble, `Date,Description,Amount,Balance` previews each row's running balance as its amount (995.50 and 2230.06 instead of -4.50 and 1234.56), "2 Valid", and the header itself is listed as a row to skip

**Severity:** major. A free-path import books wrong amounts that pass every check. **Owner:** `dashboard` (client only; no API change). **Estimate:** 45–60 minutes including the tests. **A2:** many bank exports put the account name, number or statement period above the table, and a newcomer importing one gets the running balance where each transaction's amount belongs.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-07, verifying `d5d8e7811` (w4/m65). A local production build of HEAD `5f5e89def` was served against the managed API. Isolated headless Chromium 153 at 1440×1000, signed in as the QA owner, on the disposable `mcp-agent-eval` ledger. Preview only: every mutation and AI call was aborted, and nothing was imported. Production serves the same parser, so it behaves the same way.

## Repro

Upload each file on `/ledger/<owner>/<ledger>/import`.

| File | Preview |
| --- | --- |
| `Account: Checking ****1234` / blank / `Date,Description,Amount,Balance` / `2026-08-01,Coffee,-4.50,995.50` / `2026-08-02,Salary,1234.56,2230.06` | **2 Valid · 2 Errors.** Row 3: Payee `Coffee`, Description `-4.50`, **Amount `995.50`**. Row 4: Payee `Salary`, Description `1234.56`, **Amount `2230.06`**. Row 2 is the header (`Date · Description · Amount · Balance`, "Invalid date format", "Amount must be a valid number"). The panel says the error rows "will be skipped during import", and Continue to Configure is enabled. |
| The same table with no line above it (control) | 2 Valid, amounts -4.50 and 1234.56 (see w5/1531 for its Payee) |
| Three preamble lines, a blank line, then `Date,Payee,Description,Amount` and two rows | 2 Valid · 4 Errors: each preamble line and the header are listed as rows with errors |
| `sep=;` (Excel's separator line) above `Date;Payee;Description;Amount` | "We couldn't read this CSV's columns" with no reason, and only the paid AI offer |

`bea import --csv auto` refuses the same preamble file and names the `--csv skip=` value that starts at the header (`cli/src/bea_engine/csv_mapper.py` `_header_line_for`).

## Cause

- `dashboard/src/features/importer/hooks/use-csv-parser.ts:282` looks for a header only in `records[0]`. When that record is not one, `columnFields` is null (`:290`), and `readRecordFields` reads every record by position as Date, Payee, Description, Amount (`:238-239`). A later record that names its columns is read as data too.
- `dashboard/src/features/importer/hooks/use-multi-stage-parser.ts:73` sends any result with a valid row to Preview, so two well-formed rows read in the wrong positions reach Configure.
- w4/311 kept delimiter detection to the first nonblank record. That fix was about choosing the delimiter. It did not decide that a header lower down should be read by position.

## Fix

- Look for the header among the first records, as the CLI does (it checks 10). Skip blank records, preamble lines with fewer fields, and an Excel `sep=<c>` line, which also sets the delimiter.
- When a record there is a recognized header (`detectHeaderRow(...).isHeader`), read the rows below it by name. Leave the lines above it out of Preview, and say "N lines above the header were skipped".
- Never read rows by position when any record in the file is a recognized header. If the header cannot be used, refuse the file, naming its line.
- Headerless four-column files keep their documented positional reading.

## Acceptance

- [ ] The preamble `Date,Description,Amount,Balance` file previews -4.50 and 1234.56 as amounts. No row is read from the balance, and the header is not listed as a row (its Payee handling is w5/1531).
- [ ] The preamble `Date,Payee,Description,Amount` file previews 2 Valid and 0 Errors, and says how many lines it skipped.
- [ ] The `sep=;` file previews 1 Valid with -12.50 and no AI offer.
- [ ] A headerless `2026-08-01,Acme,Coffee,-4.50` file still previews as before.
- [ ] Parser tests cover each file above and fail on the current code. The dashboard gates pass.

**Dedupe:** searched `.pm/**` for preamble, "lines above", "header row", `sep=`, positional, Balance and `skip=`. w4/311 (done) covers only delimiter detection. w4/m65 (blocked on deploy) covers date spellings and extra columns under a first-row header, and its source note w5/1446 covers the `Balance` column there. No open item covers a header below the first row.

**Extended 2026-12-08** (`dashboard-qa` routine). This still reproduces after `410f20d74` (w0/m11). That commit changed which header names are read, not where the header is looked for: `use-csv-parser.ts:283` still reads `records[0]` only. On a local production build of HEAD `775970238` against the managed API (headless Chromium 153, 1440×1000, mutations and AI aborted), the preamble `Date,Description,Amount,Balance` file still previews 2 Valid · 2 Errors with amounts **995.50** and **2230.06**. The `sep=;` file is still refused with no reason. One more shape fails the same way:

| File | Preview |
| --- | --- |
| A Sparkasse-style export: `"Umsätze Girokonto";"DE00 1234 5678 9012 3456 78"` / `""` / `"Buchungstag";"Valutadatum";"Auftraggeber/Empfänger";"Verwendungszweck";"Betrag";"Saldo"` / two quoted `;` rows | "We couldn't read this CSV's columns · **Record 1 isn't valid CSV: a quote is left open, or text follows a closing quote.**" Only the AI offer. Record 1 is valid `;` CSV. |

Cause: `detectDelimiter` (`use-csv-parser.ts:65-82`) decides from the first nonblank record only. A two-field preamble line matches neither a header nor four columns, so it falls back to `,`, and the quoted `;` preamble line then reads as malformed. Searching for the header among the first records, as the Fix above says, should also take the delimiter from that header record. Add this file to the acceptance list: it must not report record 1 as malformed. Its German header names are w5/1561.
