# w0 · m11 — Smart Import and `bea import` read a Chase-style bank export as downloaded

**Worker:** worker1 **Goal:** a bank export whose columns are named the bank's way, with no Payee column and a date called `Posting Date` or `Transaction Date`, imports on Smart Import's free CSV path as downloaded, and `bea import --csv auto` reads it or suggests the right columns. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Smart Import reads the bank's own column names and needs no Payee column — **DONE** | 60m | — |
| [t002](./done/t002.md) | `bea import --csv auto` never takes a DEBIT/CREDIT column for the narration, and its example names the columns a bank means — **DONE** | 45m | — |
| [t003](./done/t003.md) | Chase-layout fixtures shared by dashboard and CLI tests; the upload hint names what is read — **DONE** | 30m | t001, t002 |
| [t004](./done/t004.md) | Production check after the dashboard deploy — **DONE** | 20m | t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t002, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 20m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 30m | t005 |
| [t008](./done/t008.md) | Closeout — **DONE** | 15m | t004, t007 |

## Unblocked

**Unblocked 2026-12-09** — the production deploy of 2026-12-09 serves the dashboard entry chunk `main-DsQ1_c9E.js`, built at `f29e9e737`, which contains `410f20d74` (this milestone) and `d5d8e7811` (w4/m65). The served bundle carries "The date column can also be headed". t004's production check then held at both widths, recorded in [t004](./done/t004.md), and t008 closed the milestone.

History of the block:

**Blocked 2026-12-08.** Every implementation and closing task that can run here is done. What is left is the production check, t004, and the Closeout, t008, which depends on it.

- **Blocker:** production does not carry the change. Production does not deploy from `main` automatically, and the dashboard change lands in `410f20d74`. The CLI half needs no deploy: the definition of done checks it on `main`, where it holds (`d3990bde8`).
- **Landed on `main`:**
  - `d3990bde8` (CLI, t002): `bea import --csv auto` reads the synthetic Chase checking export with `Description` as the narration, and refuses the card export with `--csv 'date=Transaction Date,amount=Amount,narration=Description,category=Category'`.
  - `410f20d74` (dashboard, t001 and t003, with the closing tasks t005–t007): both Chase layouts reach Preview with every row valid in the parser tests. No browser run against a local build was made.
- **Unblock:** the owner deploys the dashboard from `main` at or after `410f20d74`. This can be the same deploy that w4/m65 waits on, if it is taken at or after that commit. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t004 as written.
  - Check that the served import chunk carries a new string, such as "The date column can also be headed".
  - On the QA owner's disposable ledger, signed in, upload each fixture in headless Chromium at 1440×1000 and 390×844, with mutations and AI calls aborted. The fixtures are `dashboard/src/features/importer/hooks/__tests__/fixtures/chase-checking.csv` and `chase-card.csv`, plus a `Date,Payee,Description,Amount` control. Set the files through Chromium's `DOM.setFileInputFiles`, as in w4/m65.
  - The checking file must show 3 valid rows: 2026-09-13, 2026-09-12 and 2026-09-10, with no payee, the `Description` text, and -2500.00, 3100.00 and -54.21.
  - The card file must show 2026-09-06, 2026-09-05 and 2026-08-30 (the `Transaction Date`, not the `Post Date`), with -20.54, -4.75 and 500.00.
  - The control must read with its payees.
  - Then rerun w4/m65's fixtures per its definition of done, record the evidence in t004, and run t008.

## Definition of done

- On production, signed in on the QA owner's disposable ledger, with mutations and AI calls aborted in the browser, at 1440×1000 and 390×844:
  - a Chase checking export (`Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #`, `MM/DD/YYYY` dates, a trailing `,` on each row) reaches Preview on the free path with every row valid, the date from `Posting Date`, `Description` as the narration, no payee, and the signed amounts as written;
  - a Chase card export (`Card,Transaction Date,Post Date,Description,Category,Type,Amount,Memo`) does the same, with the date from `Transaction Date`;
  - a `Date,Payee,Description,Amount` file reads exactly as before, and the w4/m65 fixtures (date spellings, `Balance` column, trailing delimiters, refused currency and direction columns) behave as w4/m65's definition of done says.
- On `main`, `bea import --csv auto --account Assets:Bank` reads the Chase checking export with `Description` as the narration. For the Chase card export it either reads it with `Transaction Date` and `Description`, or refuses with an example `--csv` line that names those two columns. No example ever names `Details` while its values are only DEBIT/CREDIT words.
- Tests on both sides fail on the pre-change code. Dashboard (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`) and CLI checks (the `ci-cli` job's commands) pass.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w0` item 1, 2026-12-07, routed to w0 by the user via `/pmx` on 2026-12-08. The brainstorm item also covered date spellings and extra columns (w5/1481, w5/1446). Those shipped meanwhile in [w4/m65](../../../w4/blocked/m65/README.md) (`d5d8e7811`, waiting on the dashboard deploy), so this milestone keeps only what w4/m65 leaves out.
- **Evidence:**
  - Re-verified at `45245329c` (after w4/m65): the dashboard's `HEADER_ALIASES` (`dashboard/src/features/importer/utils/csv-validator.ts`) accepts only `date`, `payee`, `description`/`narration` and `amount`, and `REQUIRED_FIELDS` requires all four. A header with no Payee column, or a date column named `Posting Date` or `Transaction Date`, is not recognized, and the page offers only paid AI parsing.
  - Chase's real layouts, from the test fixtures of the public `beancount-chase-bank` importer (read 2026-12-07): checking `Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #` with `09/13/2021` dates; card `Card,Transaction Date,Post Date,Description,Category,Type,Amount,Memo`. Neither has a Payee column.
  - `bea import --csv auto` at `45245329c` (run 2026-12-08 on synthetic rows in those layouts) refuses both. For the checking export it says "Several columns could be narration (Description, Details)" and suggests `--csv 'date=Posting Date,amount=Amount,narration=Details'`. `Details` holds only DEBIT/CREDIT, so following the suggestion books every narration as "DEBIT" or "CREDIT". The cause is `first_claimant`, which takes the first matching column in header order (`cli/src/cli/csv_mapper.py` and `cli/src/bea_engine/csv_mapper.py`, `_HEADER_SYNONYMS`).
  - People build around this at their own cost: a GitHub search for "beancount importer" returned 101 repositories on 2026-12-07. Many are single-bank CSV importers still maintained in November 2026 (`beancount-dkb`, `beancount-ing`, `beancount-n26`, `beancount-chase-bank`). Those users write Python; Beancount.io's hosted users import through this page instead.
  - How often Smart Import is used is not known here: analytics could not be read from this session.
- **Goal linkage:** **A2 — Frictionless onboarding.** The first import is a newcomer's first ledger write. **A1:** a coding agent copies `bea import`'s suggested `--csv` line as written, so the suggestion must be right.
- **Expected outcome:** after the deploy, someone with a Chase account uploads the CSV the bank gave them and reaches Preview for free, with no spreadsheet edits and no AI tokens spent. An agent running `bea import` on the same file imports it with the bank's descriptions. In analytics, `import_completed` per visitor of the import page should rise against the two weeks before the deploy.
- **Why now:** w4/m65 just rebuilt this parser (header aliases, extra columns, date order), so the header-name change is small and lands on fresh code. Its production check rides the same dashboard deploy that w4/m65 waits on.
- **Adoption surface:** included. The upload hint states which columns the free path reads, in 15 languages, and `bea import`'s refusal text is what a person or an agent follows.

## Scope and dedupe

Searched `.pm/**` (open, `done/`, `blocked/`) on 2026-12-08 for `Posting Date`, `Transaction Date`, payee column, Chase, `HEADER_ALIASES` and `narration=Details`. Nothing open covers it. w4/m65 owns date spellings, extra and trailing columns, and the currency, direction and amount refusals; this milestone does not change those rules. Reading separate debit and credit columns on the free path stays out of scope, as in w4/m65.
