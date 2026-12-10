# w0 · m14 — Smart Import never books a running balance as an amount, and previews a year of rows

**Worker:** worker1 **Goal:** a bank CSV uploaded as the bank gave it reaches Smart Import's Preview with the bank's own amounts, or is refused with a reason the reader can act on. Lines above the header, an Excel `sep=` line and column names in the reader's language no longer make the free path read a running balance as each row's amount, a year of a busy account previews without crashing the tab, and a one-currency Source Account sets the import's currency. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Find the header among the first records, skip preamble and `sep=` lines, and take the delimiter from the header record (w5/1530) — **DONE** | 60m | — |
| [t002](./done/t002.md) | Read each catalog's translated column names and common bank names, and refuse a header-shaped first row by naming its cells instead of reading it by position (w5/1561) — **DONE** | 60m | t001 |
| [t003](./done/t003.md) | Preview renders a bounded window: 20,000 rows reach Preview without a crash, and a file past the row limit is refused with the limit named (w5/1532) — **DONE** | 60m | — |
| [t004](./done/t004.md) | A one-currency Source Account sets Currency, and a currency it refuses gets a notice before Import (w5/1563) — **DONE** | 45m | — |
| [t005](./done/t005.md) | Production check after the backend-v2 and dashboard deploys — **DONE** | 20m | t001, t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t001, t002, t003, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 30m | t006 |
| [t009](./done/t009.md) | Closeout — **DONE** | 15m | t005, t008 |

## Unblocked

**Unblocked 2026-12-09** — the owner's dashboard deploy of 2026-12-09 cleared it. `https://beancount.io` now serves the entry chunk `main-Bjor81eP.js`, which carries this milestone's strings ("CSV files can have up to {count} rows", "lines above the header row", "Smart Import reads up to {count} rows from one CSV"), and `https://beancount.io/api-gateway/schema.graphql` lists `currencies: [String!]!` on `LedgerAccountItem`. t005's production check then held at both widths, including the one EUR import written and restored byte for byte, recorded in [t005](./done/t005.md), and t009 closed the milestone.

History of the block:

**Blocked 2026-12-09.** Every implementation and closing task that can run here is done. What is left is the production check, t005, and the Closeout, t009, which depends on it.

- **Blocker:** production does not carry the change, and production does not deploy from `main` automatically. Every bullet of the definition of done is checked on production. Production's last deploy (2026-12-09) was built at `f29e9e737`, before this milestone's commit.
- **Landed on `main`:** `792a11eca` (dashboard; t001–t004 and the closing tasks t006–t008).
  - The header is looked for among the first 10 records, its record sets the delimiter (or Excel's `sep=` line does), the lines above it are left out and counted in Preview, and an unusable header is refused with its line named.
  - Each catalog's column names in all 15 languages and common bank names are read; a header in words Smart Import does not know is refused, naming its cells, never read by position.
  - Preview and Configure page 100 rows; Import goes in batches of at most 1000 entries and reports a partial import; a CSV over 20,000 rows is refused with the limit named.
  - A one-currency Source Account sets Currency unless the reader chose one, and a currency the Source Account or a row's target refuses gets a notice before Import. Production backend-v2 already serves the account `currencies` this reads (2026-12-09 deploy).
  - Parser and rendered tests cover each file of the definition of done and fail on the pre-change code. A local production build against the managed API, at 1440×1000 and 390×844, previewed each file as the definition of done says, showed "20,000 Valid" in under 0.4 s and refused the 60,000-row file (see [t003](./done/t003.md)); the Source Account write was not run there.
- **Unblock:** the owner deploys the dashboard from `main` at or after `792a11eca`. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t005 as written. Check that the served dashboard carries "lines above the header row" and "Smart Import reads up to 20,000 rows", then run each definition-of-done bullet at 1440×1000 and 390×844 with mutations and AI calls aborted, except t004's single write on the disposable ledger, restored byte for byte. Record the evidence in t005, then run t009.

## Definition of done

- On production, signed in on the QA owner's disposable ledger, with mutations and AI calls aborted in the browser unless a step says otherwise, at 1440×1000 and 390×844:
  - [source-w5-1530.md](./source-w5-1530.md)'s preamble `Date,Description,Amount,Balance` file previews -4.50 and 1234.56 as amounts, never 995.50 or 2230.06, does not list the header as a row, and says how many lines above the header it skipped. The preamble `Date,Payee,Description,Amount` file previews 2 Valid and 0 Errors. The `sep=;` file previews 1 Valid with -12.50 and no AI offer. The Sparkasse-style file is not reported as malformed at record 1.
  - In German, [source-w5-1561.md](./source-w5-1561.md)'s `Datum;Beschreibung;Betrag;Saldo` file previews 2 Valid with -4.50 and 1234.56 and no Saldo cell anywhere, or it is refused with the unrecognized header cells named and no row previewed. `Fecha,Concepto,Importe,Saldo` never previews 995.50 or 2230.06 as an amount. `Datum;Beschreibung;Betrag` previews on the free path, or the German hint no longer tells the reader to use those names.
  - [source-w5-1532.md](./source-w5-1532.md)'s 20,000-row CSV reaches Preview with "20,000 Valid" in under 2 s on a desktop browser, without a crash. A 60,000-row CSV either previews or is refused with a message naming the row limit, and the tab never crashes. Editing or deleting a row on a later page still updates the counts.
  - With [source-w5-1563.md](./source-w5-1563.md)'s EUR card as Source Account on a USD ledger, Currency becomes `EUR`, and the import writes `-4.50 EUR` / `4.50 EUR` on the first try (written once on the disposable ledger, then restored byte for byte). With Currency set to `USD` by the reader, a notice shows before Import.
  - A headerless `2026-08-01,Acme,Coffee,-4.50` file and the English `Date,Payee,Description,Amount` control read exactly as before, and w0/m11's and w4/m65's fixtures still behave as their definitions of done say.
- Parser and rendered tests cover each file above and fail on the pre-change code. The dashboard gates (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`) pass, and `yarn i18n:check` is clean.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w0` item 1, 2026-12-09, routed to w0 by the user via `/pmx` on 2026-12-09. It promotes four notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1530.md](./source-w5-1530.md), [source-w5-1561.md](./source-w5-1561.md), [source-w5-1532.md](./source-w5-1532.md) and [source-w5-1563.md](./source-w5-1563.md).
- **Evidence:**
  - Failures on the shipped surface (2026-12-07/08). w5/1530 (major): a line above the header makes Preview read each row's running balance as its amount, with "2 Valid" and Continue enabled; it still reproduced after `410f20d74` (w0/m11). w5/1561 (major): a German file headed the way the German upload hint asks reads the balance as the amount, or is sent to paid AI parsing. w5/1532 (major): a 20,000-row, 815 KB CSV crashes the tab on `https://beancount.io`, though the page promises files up to 10 MB. w5/1563 (minor): a EUR card on a USD ledger imports as USD and is refused only after Import.
  - People build around messy bank CSVs at their own cost: [beancount/beangulp#196](https://github.com/beancount/beangulp/issues/196) (opened 2025-12-11, last activity 2026-01-04) describes bank exports with "a variable number of header lines" that importers must skip up to the column header, and a commenter gave up on `csvbase` and wrote importers from scratch. Those users write Python; Beancount.io's hosted users meet the same exports through this page instead.
  - How often Smart Import is used is not known: analytics could not be read from the session that proposed this. The owner was asked for the `import_completed` and `import_failed` counts.
- **Goal linkage:** **A2 — Frictionless onboarding.** The first import is a newcomer's first ledger write, and two of these failures write wrong amounts that pass every check.
- **Expected outcome:** after the deploys, someone uploads the CSV their bank gave them, with its account line on top, its German column names or a year of rows, and reaches Preview on the free path with the bank's amounts, or reads one sentence that says what to change. In GA4, `import_failed` as a share of import attempts should fall, and `import_completed` per visitor of the import page should rise, against the two weeks before the deploy; the owner reads those numbers.
- **Why now:** w0/m11 and w4/m65 just rebuilt the header reader (`use-csv-parser.ts`, `csv-validator.ts`), and their production checks wait on the same dashboard deploy. Landing this first lets one deploy and one check cover the whole import page. w5/1563 is the last form left from w0/m13's account currencies, whose field is on `main`.
- **Adoption surface:** included. The upload hint and the new refusals are what a reader follows, in 15 languages.

## Scope and dedupe

Searched `.pm/**` (open, `done/`, `blocked/`, `## Dropped`) on 2026-12-09 for preamble, `sep=`, Datum, Betrag, localized headers, virtualization, row limit, Source Account currency and `defaultCurrency`. w0/m11 and w4/m65 (both blocked on the deploy) cover English bank column names, date spellings and extra columns under a first-row header; this milestone does not change those rules. w5/1531 (no Payee column) is satisfied on `main` by w0/m11 and stays in w5 for its production check. Reading separate debit and credit columns, the CLI's `bea import`, and receipt review's payment-account currency (unless it fits in t004's change) are out of scope.
