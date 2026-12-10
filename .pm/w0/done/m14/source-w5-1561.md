# Smart Import tells a German, Spanish or Japanese reader to head the columns in their own language, then reads such a header by position: `Datum;Beschreibung;Betrag;Saldo` previews "2 Valid" with each row's balance as its amount (995.50 and 2230.06 instead of -4,50 and 1.234,56), and `Datum;Beschreibung;Betrag`, the hint's own three names, is refused with only the paid AI offer

**Severity:** major. The free path books wrong amounts that pass every check, from a file laid out exactly as the page asks. **Owner:** `dashboard` (`features/importer`, client only; no API change). **Estimate:** 45–60 minutes including the tests. **A2:** a newcomer whose interface is in German, Spanish, Japanese or any of the other 11 translated languages follows the upload hint, names the columns in that language, and either gets the running balance as every amount or is sent to spend AI tokens.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-08, verifying `410f20d74` (w0/m11). A local production build of HEAD `775970238` was served against the managed API. Isolated headless Chromium 153 at 1440×1000, signed in as the QA owner on the disposable `qa-20261102-units-by-cost` ledger, in English, German (`?lang=de`) and Japanese (`?lang=ja`). Preview only for these files: every mutation and AI call was aborted. Production serves the same header reader.

## Repro

Upload each file on `/ledger/<owner>/<ledger>/import`.

| File | UI language | Preview |
| --- | --- | --- |
| `Datum;Beschreibung;Betrag;Saldo` / `01.08.2026;Bäckerei Brötchen;-4,50;995,50` / `02.08.2026;Gehalt August;1.234,56;2.230,06` | German | **2 gültig · 1 Fehler.** Row 2: Zahlungsempfänger `Bäckerei Brötchen`, Beschreibung `-4,50`, **Betrag `995.50`**. Row 3: Beschreibung `1.234,56`, **Betrag `2230.06`**. Row 1 is the header, listed as a row with "Ungültiges Datumsformat". Continue to Configure is enabled, and the error row "will be skipped". Same in English. |
| `Fecha,Concepto,Importe,Saldo` / `01/08/2026,Cafetería,-4.50,995.50` / `02/08/2026,Nómina,1234.56,2230.06` | English | 2 Valid · 1 Error, amounts **995.50** and **2230.06**, descriptions `-4.50` and `1234.56`, the header listed as row 1 |
| `Datum;Beschreibung;Betrag` and the same two rows | German | "Die Spalten dieser CSV-Datei konnten nicht gelesen werden", and the card's own text reads "Der Smart Import liest CSV-Dateien mit den Spalten Datum, Beschreibung und Betrag … kostenlos". Only "Mit KI auslesen (verbraucht KI-Tokens)" is offered. |
| `日付,支払先,説明,金額,残高` and two rows | Japanese | "この CSV の列を読み取れませんでした", while the card says it reads files with 日付・説明・金額 columns. Only the AI offer. |
| `Date,Description,Amount,Balance` (control) | English | 2 Valid, no payee, -4.50 and 1234.56, Balance ignored |

The German hint says "Verwenden Sie Spalten für Datum, Beschreibung und Betrag … andere Spalten wie Saldo werden ignoriert". The Spanish one says "Usa columnas para Fecha, Descripción e Importe … las demás columnas, como Saldo, se ignoran". A file laid out as either hint says is the first row of the table above.

## Cause

- `dashboard/src/features/importer/utils/csv-validator.ts:823` (`HEADER_ALIASES`) holds English names only. `detectHeaderRow` (`:995`, `:1019`) returns `isHeader: false` for any header with no English date name, so a translated header is not recognized.
- `dashboard/src/features/importer/hooks/use-csv-parser.ts:283` and `:292`: an unrecognized first record is read as data, and `readRecordFields` (`:239`) reads every record by position as Date, Payee, Description, Amount. A four-column file of Date, Description, Amount and Balance therefore puts the balance in Amount. A three- or five-column one fails the width check and goes to the AI offer.
- `use-multi-stage-parser.ts:73` sends any result with one valid row to Preview, so the shifted rows reach Configure.
- `importer.upload.*` copy in every catalog but `en.ts` (for example `locales/de.ts:77`, `:125`, `:137`, `locales/es.ts:76`, `locales/ja.ts`) translates the column names. This was recorded as "older drift" in w4/m65 t005 and w0/m11 t005, but no item was opened for it.
- w5/1530 has the same positional reading under a preamble. Its fix only stops positional reading when *some* record is a recognized header, and a translated header is never recognized, so that fix does not cover this.

## Fix

- Read the column names each catalog's hint gives in its own language as aliases of the same fields, plus the common bank names for them. Examples are `Buchungstag`, `Verwendungszweck`, `Betrag`, `Saldo` (ignored like Balance), `Fecha`, `Concepto`, `Importe`, `Libellé`, `Montant`, `日付`, `摘要` and `金額`. Match them the way English names are matched now: case-folded, trimmed, ranked.
- Never read a file by position when its first record is clearly not data, meaning its date cell is not a date and its amount cell is not a number while the rows below have both. Refuse that file instead and name the unrecognized header cells: "Row 1 looks like a header, but Smart Import doesn't know these column names: Datum, Beschreibung, Betrag, Saldo." Headerless four-column files keep their documented positional reading.
- Alternatively, keep the parser English-only and make every catalog's hint and refusal name the English header words, such as `Date`, `Description` and `Amount`. The positional refusal above is needed either way.

## Acceptance

- [ ] In German, `Datum;Beschreibung;Betrag;Saldo` previews 2 Valid, 0 Errors, no payee, and -4.50 and 1234.56. No cell from Saldo appears anywhere. Or, if the parser stays English-only, the file is refused with the header named and no row previewed.
- [ ] `Fecha,Concepto,Importe,Saldo` never previews 995.50 or 2230.06 as an amount.
- [ ] `Datum;Beschreibung;Betrag`, the German hint's three names, previews on the free path, or the German hint no longer tells the reader to use those names.
- [ ] A headerless `2026-08-01,Acme,Coffee,-4.50` file and the English control read as before.
- [ ] Parser tests cover each file above and fail on the current code. The dashboard gates pass.

**Dedupe:** searched `.pm/**` (open, `done/`, `blocked/`) for Datum, Betrag, Fecha, Libellé, 日付, "localized header", "English header names" and "read as a data row". The only hits are the "older drift" lines in `w4/blocked/m65/done/t005.md` and `w0/blocked/m11/done/t005.md`, which were recorded but not filed. w3-routine/643 (done) covers the `;` delimiter only. w5/1530 (open) covers a recognized header below a preamble. w0/m11 and w4/m65 only add English bank names.
