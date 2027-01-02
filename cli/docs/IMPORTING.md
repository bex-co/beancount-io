# Importing bank exports

A bank CSV or OFX/QFX export needs no Python importer. When its header row names columns bea
recognizes, `bea import statement.csv --account Assets:Checking` is the whole
command; otherwise name the columns with `--csv`. Either way bea previews the
resulting Beancount directives, checks duplicates, validates the candidate
ledger, and applies only when requested. OFX/QFX exports follow the same shape —
`bea import statement.ofx --account Assets:Checking` — and are documented under
[OFX without an importer (`--ofx`)](#ofx-without-an-importer---ofx); what follows
walks through CSV.

```bash
bea --no-input init books --currency USD --date 2026-08-01
cat > statement.csv <<'EOF'
Date,Payee,Narration,Amount
2026-08-02,Whole Foods,groceries,-20.00
2026-08-03,Shell,gas,-40.00
2026-08-04,Unknown Shop,mystery,-9.99
EOF
bea --file books/main.bean add open --date 2026-08-01 --account Expenses:Transport:Fuel -c USD
cat > rules.toml <<'EOF'
[[rule]]
match = "whole foods|trader joe|corner market"
account = "Expenses:Groceries"

[[rule]]
match = "shell|chevron|exxon"
account = "Expenses:Transport:Fuel"
EOF
bea --file books/main.bean import statement.csv --csv date=Date,amount=Amount,payee=Payee,narration=Narration --account Assets:Checking --rules rules.toml
bea --file books/main.bean import statement.csv --apply
```

The first import previews every row; the mapping is remembered, so `--apply`
re-runs flag-free. The `rules.toml` above matches the bundled
[rules example](examples/rules.toml). The walkthrough as written exits **0**
throughout and leaves one `!`-flagged row for the categorization queue below.
A Python importer remains the advanced path for formats neither no-code path
covers; it is documented after them, under
[A Python importer (`--config`)](#a-python-importer---config).

The preview includes every directive, destination accounts, row status, date,
payee, signed source amount, a unified ledger diff, and validation errors.
Duplicate candidates show the existing entry and its source location beside
the explanation. Fix categories or account openings
in the mapping, rules, or ledger, then rerun the preview. `--apply`
recomputes the preview from the current files and refuses an invalid result.
The human preview offers `--apply` when entries are ready and no unresolved
review blocks the import. With only exact duplicates or skipped rows it says
`Nothing new to import.`; blocked or conflicting rows ask for resolution and
another preview. Possible duplicates under the default review policy ask for
a `--duplicates skip/include` decision before previewing again.
A ledger that already fails validation blocks the import; `--allow-errors`
previews and applies over semantic errors such as a failing balance assertion,
never over syntax errors, and lists what it tolerated under
`validation_warnings` in JSON. Syntax errors stop both preview and apply,
even with the flag: fix the named file and line before any rows can be
reported ready.
Rows dated before a sale that the ledger already has can change the gain of that
sale, where a method such as `FIFO` picks its lots. The preview says which gain
changes and gives the line that keeps it, before anything is written; see
[USAGE.md](USAGE.md#investment-postings-and-metadata).
A concurrent ledger change during preparation causes exit **4**; no entries
are appended. An `--apply` refused because duplicates need review also exits
**4**, including under `--no-input`. A successful preview or an explicit
decision to skip all duplicates exits **0**.
There is no automatic categorization model or hosted request in this command.

For split ledgers, add `--into 2026.bean` to write an included file while
`--file books/main.bean` continues to identify the validation root. The
destination is relative to the root ledger's directory and must already be
included by a literal path or glob. The preview's `into` and diff identify the
actual destination. If it does not exist, a successful `--apply` creates it;
previews, rejected imports, and imports with nothing new leave it absent.

## CSV without an importer (`--csv`)

The mapping implements the same identify/account/extract shape as a Python
importer, so preview, duplicate matching, validation, diff, and apply are
unchanged. The walkthrough above is the whole interface; this section is the
reference:

`--csv` takes `field=Column` pairs separated by commas; double-quote a column
name that holds a comma itself, as in `--csv 'date=Date,payee=Payee,amount="Amount (USD, net)"'`.
Inside the quotes two double quotes in a row are one literal quote, as in CSV, so a header
`Memo "` is written `narration="Memo """`.
`date` is required, as is at least one of
`payee` and `narration` — a single bank description column belongs in
`narration`, which keeps the payee field free for the merchant that
payee-based reporting groups by. An export that heads who paid and who was
paid apart, such as DKB's `Zahlungspflichtige*r` and `Zahlungsempfänger*in`,
puts the account holder in one of the two on every row: map who was paid as
`payee=` and who paid as `payer=`, and a row that moves money into the account
takes its payee from `payer=` (a blank cell leaves it without one) while every
other row keeps `payee=`. Switching an existing import to `payer=` keeps its
earlier rows' ids: such a row is also looked up under the id it had with its
payee read from `payee=`, which counts only for an entry of the same date and
source amounts that no other row's own id names, so the overlap of the next
export is skipped rather than booked again under who paid. If you re-dated the
entry since, its row is a possible duplicate. `payer=` needs
`payee=`; Smart Import reads DKB's export the same way. `id` and `currency`
are optional. Amounts
take either `amount=Column` or the `debit=A,credit=B` pair (exactly one of the
two). With the pair, the *column* decides the direction and the cell supplies
only the magnitude: a debit posts negative and a credit positive however the
bank signed the cell, so a `Money Out` column printed `-4.50` still posts
`-4.50`. A column that mixes non-zero signs is refused naming the column and
the two disagreeing rows — map it as `amount=` instead, where the sign *is* the
direction. When the export carries unsigned magnitudes with a direction column
(`Type` holding DEBIT/CREDIT, D/C, Dr/Cr, or Af/Bij; PayPal's
`Balance Impact` holding Credit/Debit; Wise's `Direction` holding OUT/IN;
Alipay's and WeChat Pay's `收/支` holding 支出/收入; a Volksbank or
Raiffeisenbank `Soll/Haben` holding S/H or Soll/Haben), map it with
`direction=Column`: the column decides each row's sign and the cell supplies
only the magnitude, as with the pair. A row that PayPal marks `Memo`
(an invoice sent, an authorization) moved no money: it is left out, its date
is not read, the preview names it ("Left out 1 row(s) that move no money, …"),
and `skipped_no_money` counts it. Unknown or blank direction cells are refused
with the row named, and so is a row that has no direction although its money
can have moved: Wise's `NEUTRAL`, Alipay's `不计收支` and WeChat Pay's `/`
stand on conversions, withdrawals and transfers between your own accounts.
Write the file's word for money out or in (`OUT` or `IN`, `支出` or `收入`) in
that cell of the export, by what the row did to the account you import, or
delete the line if it did nothing to it.
`direction=` combines with `amount=` only — not with the pair, which already
decides the direction, and never with `sign=ledger`. An unmapped column whose
values are only direction words is refused while the amounts carry no sign,
naming the column and the mapping that reads it; neutral rows among them do
not clear it. Amounts with signs do not need the column, unless it marks a row
`Memo`: that file is refused too, with those rows and the whole `--csv` line
that leaves them out, or they would be booked as money. DEBIT/CREDIT, 支出/收入
and Soll/Haben count under any header, while the abbreviations, OUT/IN and S/H
count only under a header that names a direction (`Type`, `Direction`,
`Balance Impact`, `收/支`, `Soll/Haben`, `S/H`,
`Soll-/Haben-Kennzeichen`), so a `Note` column of In/Out or a `Size` column
of S/H is left alone. A blank header counts as one that names a direction,
since nothing says the column is anything else. No `--csv` name reaches such
a column, so its refusal gives the mapping in use by position instead:
`header=none`, a `skip=` that also passes the header row, each column by its
number, and `direction=` the blank column's, keeping `encoding=`,
`decimal=` and the delimiter.
Exactly one cell per row must be filled, and a cell that parses to
zero counts as empty, so the `Debit=30.00,Credit=0.00` shape banks zero-fill
imports as `-30.00`. Amount, debit, and credit cells must use decimal notation (`1000`,
not `1e3`); a notation error names the row and column before anything is written.
Cells may carry currency symbols (`$4.50`, `4,50 €`) or ISO 4217 codes on
either side of the number (mBank's `-1 234,56 PLN`, `PLN -1 234,56`), thousands
separators, accounting parentheses or a trailing minus for negatives (one
marker per cell: `(-5.00)` is refused rather than read as `+5.00`; the
typographic minus `−`, U+2212, reads as `-`; the marker may stand on either side
of the symbol or code, so `-$1,234.56`, `$-1,234.56` and `$(1,234.56)` are one
amount); any other word beside the number (`zł`, `kr`) is refused, naming it.
Comma decimals are read too —
the point-vs-comma convention is resolved from the whole column, and a column
mixing `1,000.00` with `1.000,00` is refused rather than guessed. A lone
`1,234` stays a thousands group, but `0,125` and `1613,030` cannot be one,
so they import as `0.125` and `1613.030`. A cell with two dot groups
(`1.650.000`) can only be dot grouping — no convention writes two decimal
points — so it settles the column to comma decimals. A dot-only column that
could be either (`650.000` against an ISK account, whose currency has no
minor unit) imports as decimals with a note naming both readings; pass
`decimal=comma` (or `decimal=point`) inside `--csv` to force one. `NaN` and
`Infinity` are blocked at preview time with the row named, so `--apply` can
never write them. A failed parse names the cell, the row, and the accepted
spellings, or the other `decimal=` when only the one in force rules the cell out.
Amounts default to bank sign (outflows negative); add `sign=ledger`
when the export uses the opposite convention, as Amex, Discover and Apple Card
do for a card: a purchase is positive there and a payment negative. When a
single `amount=` column of a `Liabilities:` account looks like that and no
`sign=` was chosen, a note asks about it and gives the `--csv` line to paste.
Rows worded as payments (`ONLINE PAYMENT - THANK YOU`, or `Payment` in a `Type`
or `Category` column) decide when they all have one sign; otherwise more than
half of the amounts being positive does. It is a question, since a file of
refunds alone looks the same, and `bea` never turns the signs by itself. A typed
`sign=bank` is an answer to it. A column of fees (`Fee`, `Fees`,
`Commission`) is not booked: a Revolut row with `-100.00` in `Amount` and `0.50`
in `Fee` imports as `-100.00`. When the file's own `Balance` column moves by the
amount less the fee on every row, a note names the fee column, the number of
rows, and the total per currency that you still have to book. It counts only the
rows this import books. There is no note when the balance moves by the amounts
alone (the fee in a Wise statement is inside them), when it fits neither, or
when the file has no balance. A row's commodity is resolved in
this order: the `currency=` column, then the source account's own currency when
its `open` directive names exactly one, then the ledger's single
`operating_currency`; with none of the three, the row is refused. `currency=`
also takes a commodity name the file has no column for — `--csv
…,currency=EUR` — for an export that never states its own currency, and
takes the name of the amount column as a commodity too (`amount=EUR,currency=EUR`
for an amount column headed `EUR`), since one column cannot be both. Such a
constant must be a commodity the ledger already knows (declared with
`commodity`, named by an `open`, posted, priced, or the operating currency),
and the preview notes that every row posts in it; a value that differs from a
header only by case (`currency=CURRENCY` for a `Currency` column) is refused
with the header it probably meant, as is any other mistyped column. A
currency cell must be exactly one commodity name (`USD`, `VFIAX`, `NT.TO`),
in any case when the ledger or ISO 4217 knows it (Stripe's `usd` posts as
`USD`, with a note); anything else — a space, a comma, a line break, a
`points` that neither knows — is refused naming the row and column before the
preview, and nothing is written. A mapping that leaves the file's currency
column out posts every row in the account's currency, and a note counts the
rows for which that column names another one. bea cannot tell the currency of
the amounts from that of a purchase the card settled in your own, so the note
has a line for each: `currency=` naming the column, or `currency=USD` to keep
the rows in USD. A column that names other money (`Original Currency`,
`Local currency`) is not counted. A cell
carrying a symbol that names exactly one commodity (`€`, `₹`, …) or an ISO
4217 code (`EUR`), and contradicting the resolved currency, is refused naming
the row and the symbol or code, rather than relabelled; `$` and `¥` name
several commodities each and are
accepted as before, and `£` (GBP, GIP, FKP, SHP, EGP), `₩` (KRW, KPW) and
`₵` (GHS, GHC) are accepted when the row posts in one of the commodities they
name; the fullwidth `￡` and `￦` read as `£` and `₩`. A header that names a
currency says the same of every cell in its column: when the header of the
`amount=` column (or of `debit=` or `credit=`) is a currency code (`EUR`) or
symbol (`€`), holds one in parentheses (N26's `Amount (EUR)`, DKB's
`Betrag (€)`, `Betrag(€)`), or ends in one (`Amount EUR`, `Betrag €`), a row
that would post a commodity it does not name is refused naming the column and
the code or symbol, with the same remedies as a `€` cell. The refusal prints
options that run as pasted, in place of the ones you typed: the whole mapping
in use with `currency=EUR` added (`--csv currency=EUR` alone is refused, since
`currency=` needs its mapping beside it), and for a remembered mapping the
remembered `--account`, `--date-format`, `--rules` and `--default-account` too.
When the source account's `open` leaves EUR out, `currency=EUR` cannot succeed,
so the refusal leads with importing into an account open for EUR (`--account`),
then adding EUR to the `open`. A `£`, `₩` or `₵` cell is offered a `currency=`
only when the source account's `open` lists exactly one of the commodities it
names (GBP for an account open for `USD,GBP`); otherwise the refusal offers an
account open for one of them. When the file has a currency column with values
in it, the refusal asks for the row's cell to be corrected, since a constant
would relabel the other rows. A code counts when it is
an ISO 4217 code or a commodity the ledger knows; a symbol counts as it does in
a cell, so `Amount (£)` accepts any of GBP, GIP, FKP, SHP and EGP, and
`Amount ($)` and `Amount (¥)` change nothing. A header naming no code or symbol
(`Amount (Foreign Currency)`, `Amount (net)`) changes nothing.
`--account` names the source account and
is required. The file may start with a BOM and with blank lines before the
header (error line numbers still count them); when title lines push the header
down, `--csv skip=N` starts the header after N leading records, and the
refusals name the header's line with the skip that reaches it, searching the
first 100 records. The titles need not be split as the header is: unless you
passed a separator, each one is tried, and the refusal gives a `delimiter=`
beside the skip when the skip alone would read the file with another one. A
header line found only because a transaction line
follows it (ING's German export heads its date column `Buchung`, a name bea
does not read as a date) is named with its columns and a `--csv` line
carrying the skip, since the skip alone would not read it. Some banks
(Wells Fargo's account activity download among them) export no header row at
all, starting with the first transaction:
`"01/15/2025","-5.25","*","","STARBUCKS STORE 123"`. Map such a file by
position with `header=none`, counting columns from 1:
`--csv header=none,date=1,amount=2,narration=5`. Every record is then a row,
the first included, and `skip=` still drops leading records before it. Every
mapped column is a position under `header=none`, except that `currency=` may
still name a commodity; a position past the file's width is refused naming
the width. A first line that reads as a transaction — a cell a known date
format reads and another that reads as an amount, even when its description
is spelled like a column name (`DEPOSIT`, `Memo`), since a header row holds no
date — is never listed as the file's columns:
with no `--csv`, and with `--csv auto`, the refusal says the file looks like
it has no header row and gives the `header=none` line with the positions it
could read off that line. It and the 50 lines after it decide which of the
numbers are the money. A running balance settles it, wherever it stands and
overdrawn or not: the amounts are what it moves by from line to line, whether
the file runs oldest or newest first, so the balance itself is not named (a
file of two lines may fit either way round, and the refusal then says so).
Two columns never both filled on a line, or one beside an empty (or `0.00`)
column, are money out and money in: `debit=` and `credit=`. For an `Assets:`
account the balance's steps say which is which. Otherwise, with no balance or
with a card's, which may be what is owed, the refusal says which column it
took as money out, to swap if the preview shows the signs reversed. With no
balance to go by, the amount is never a column holding the same value on
every line (an account number, as ABN AMRO's tab download leads with), nor
bare digits (a row or reference number) beside a column with a decimal part,
and of several left it is the one whose sign changes from line to line. One
amount column is named with a sentence to check when its signs run against the
balance or the balance is a card's (`sign=ledger`), or when it has no signs
and a column of words such as `D` and `C` may give them (`direction=`). When
nothing stands out, the line says `amount=N`, names the columns that hold
numbers, and gives the `debit=N,credit=N` form for separate columns.
A `--csv` that names its columns by that line's
cells (`date=01/15/2025,…`) is refused too, naming the line and the
positional form, because read as the header that transaction would never be
imported. The reverse is refused too, with or without `--date-format`: under
`header=none`, a first line that holds no date and names its columns (the
cell at the mapped date position is a date column's name such as `Date` or
`Posted Date`, or the line reads as a full header) is the file's header row,
and the refusal names that line with both ways to read the file: the columns
named by that header, or the same positions with the `skip=` that passes it.
A data row that
repeats the header exactly — a page break in a paged export — is skipped with
a note, while a row whose date cell no known format reads is refused as not a
data row. Header cells are stripped before
matching, invisible format characters (zero-width spaces, direction marks,
soft hyphens, BOMs) are dropped, Unicode spaces fold to a plain space, and
the comparison is NFC-normalized — `--csv` names and remembered headers are
normalized the same way, as `--account` is for a remembered
mapping, so a composed `Descripción` names a decomposed one. A header cell
with a character left that still does not print shows it escaped in the
column listing. Field separators are detected from the header among comma,
semicolon, tab, and pipe — the one on which the header and the first rows
split into the same number of fields, so quoted `;` or dates like
`Jan 05, 2026` cannot outvote the real separator; pass `--delimiter ','`, `--delimiter ';'`, or
`--delimiter tab` to force one — or `delimiter=';'` inside `--csv` itself.
Files read as UTF-8 (with or without a BOM) unless `--csv encoding=` names
cp1252 or latin-1 — a Western European Windows export may need
`encoding=cp1252`. A bare `--csv encoding=cp1252` decodes with that codec
and then infers the mapping like `auto`; `auto` itself takes no other keys,
so `auto,encoding=cp1252` is refused naming `--csv encoding=cp1252`. Without the key, a non-UTF-8 file
fails before importing: the error names the byte offset and asks for the
export re-saved as UTF-8. If the bytes decode as cp1252, the override is
offered only on the condition that the export really uses that encoding;
successful decoding alone cannot identify its code page. A file that
neither UTF-8 nor cp1252 decodes is named as such: only latin-1, which reads
any byte, would accept it, so pass `encoding=latin-1` only if that is the
export's encoding. Either way the `--csv` value it offers keeps what you typed:
`--csv sign=ledger` is answered with `--csv sign=ledger,encoding=cp1252`. An `encoding=`, `delimiter=`, `decimal=`, or `skip=` value outside
the supported set is refused before the file is read, whatever its bytes. A
valid one still decides how the file is read when the rest of `--csv` is
wrong, so a cp1252 export with `debit=` but no `credit=` is refused for the
missing pair, never for an encoding the spec already names.
UTF-16 text (Excel's
"Unicode Text", recognized by its byte-order mark or NUL bytes) is refused
under any `encoding=` with a request to re-save it as UTF-8, and a `--rules`
file may start with a UTF-8 BOM. An export that is not CSV at all is named
for what it is, by its first line, with or without `--csv`, and never offered
a column mapping: a QIF, OFX or XML (Camt.053) file, an MT940 statement, an
HTML page saved as `.xls`, a JSON export, or a PDF. Import OFX without
`--csv`; for the rest, export the statement as CSV (an HTML `.xls` can be
saved as CSV UTF-8 from a spreadsheet) or select a Python importer with
`--config`. Unknown fields, missing columns, bad dates, and bad amounts fail
with the row number and column name, as `Row 2 (line 5)`: the row is the one
the preview's `ROW` column shows, and the physical file line follows it for
hand-editing. Rows whose mapped cells are all empty or
whitespace are skipped instead, and the preview counts them — which is why the
two numbers differ. A mapped column that appears more than
once in the header, or a quote left open at the end of the file, fails before
anything is written. So does a row carrying more fields than the header
declares — usually an unquoted separator inside a value, as in
`2026-01-02,-1,234.56,Coffee` under a three-column header. That row is
ambiguous rather than merely wrong (bad quoting, or the wrong delimiter), so
it is refused naming the file, line and field counts instead of being
truncated to fit, which silently shifted the remaining cells. Surplus cells
that are *empty* are tolerated: a trailing separator loses no data. Misuse exits **2**.

Rows — transactions, and a Python importer's balance, pad or close alike — that
would use an account the ledger never opened, an account that is not active on
the row's date (closed before it, or opened after it), or in a currency the open
directive disallows are shown `blocked`, not ready. A note or document is held
to less, as Beancount holds it: it may follow the account's `close` (a final
statement or attachment dated after it imports normally), still needs an account
the ledger opened (a never-opened account is `blocked` with the `bea add open`
line), and one dated before the account's opening is refused as `invalid`, naming
the opening date and its location, with `--apply` exiting **1**. An
inactive account's row names the `close` or `open` and its line, and says to
re-date it or to point the rule, category or `--default-account` at an open
account. An `open` that a plugin made is on no line, so the row names the plugin
instead. Each row names all its missing and inactive accounts together, so
fixing one does not reveal another on the next preview. When the source account opens
after the row and has an [opening balance](#duplicate-decisions), the reason
also names that transaction and its location: review and move
or restate it to describe the balance before the imported history, so that
history is not counted twice. Import does not edit existing opens or opening
balances. A row that is on another account already, such as the card this one
replaced, is no reason to re-date anything
([below](#rows-of-the-account-it-replaced)). A never-opened account's row names the missing account and the
`bea add open` line that fixes it. Every blocked row stays in the diff so the
proposal stays visible, and `--apply` refuses with exit **4** while any row is
blocked. Every row blocked on the same account prints the same
line — dated for the earliest of them, never later than the row it is printed
on, and allowing each currency they post — so running it once unblocks them all.
The line carries `--file` for the ledger being imported (`bea --file
books/main.bean add open …`) unless the working directory's own `main.bean` is
that ledger, so it acts on the right books wherever it is pasted. "Opened"
is read from the ledger as the import would leave it: an account a plugin such
as `auto_accounts` opens on first use, or one whose `open` the importer returns
in the same batch, does not block its rows. Nor does a row older than that first
use, last year's export for example: it moves the plugin's `open` back, though an
opening balance of the account holds the row back
([below](#duplicate-decisions)). A plugin that opens the
account on a later day all the same still blocks the row. On a ledger that loads
`beancount.plugins.nounused` (or `pedantic`) the printed line ends in
`--allow-errors`, because that plugin reports an account until something uses
it; the account staged that way does not block the import that first posts to
it. A currency mismatch offers a fix the run can apply first and widening the
`open` directive last, since widening it would book the foreign amounts as the
wrong commodity: on a CSV run's source account, the whole `--csv` mapping with
the `currency=` the account allows, unless the export itself named the row's
commodity (a mapped currency column, or the amount's header or cell), when it
is importing those rows into an account open for that currency with `--account`
instead, since `currency=` would relabel money the file states;
on a rule, category or `--default-account` account, choosing an account open
for that currency; and for a Python importer, having the importer post a
currency the account allows. An account under a root the ledger
does not use (`Foo:Bar`; the roots are its `name_*` options) can never be
opened: `--account`, `--default-account`, and rule accounts naming one exit
**2**, a category cell naming one queues the row for review, and an importer
posting to one is blocked without an `add open` suggestion. An importer's
`balance` row is blocked, naming the pad and the amount, when a pad an earlier
assertion already used would silently fill its gap — the rule `bea add balance`
refuses by; a staged pad still completes as the two-step intends. Beside shares
the account holds in lots at cost, which no pad can fill, the row is blocked
with what `bea add balance` says for the same assertion: the pad's line, the
`add transaction` that records the shares at cost, then the assertion (and, for
a pad staged for that row alone, to delete the pad first). When other rows of
the import move those shares, the last step is to import the file again.
The same holds for the `--account` itself: a row posted against its own source cancels
out, so `--default-account` naming it exits **2**, a rule naming it is left
out of that import with a note naming the rule (see
[Categorization rules](#categorization-rules---rules)), and a category cell
naming it queues the row for review. Under
`option "plugin_processing_mode" "raw"`, which runs only the plugins the
ledger lists, a `balance` row the book does not meet is checked by nothing
without `plugin "beancount.ops.balance"`, a `pad` row inserts nothing
without `plugin "beancount.ops.pad"`, and a `document` row whose path names
no file is checked by nothing without `plugin "beancount.ops.documents"`:
such rows stay `new`, and `validation_warnings` names each one, as
`bea add balance`, `bea add pad` and `bea add document` warn. A used pad that
raw mode does not process fills nothing, so it blocks no row there; with
`plugin "beancount.ops.balance"` listed the row is `invalid` instead, as any
assertion the book does not meet.

### Reading the header row

With no `--csv`, no remembered mapping, and no Python importer configured, bea
reads the mapping off the header row. `--csv auto` asks for the same reading
outright and fails naming the file's actual columns when it cannot, with a
`--csv` line that names each column the header does name and leaves `COLUMN`
only where it names none (or names two): a Westpac export whose description
column bea does not read is offered
`--csv 'date=Date,debit=Debit Amount,credit=Credit Amount,narration=COLUMN'`.
The money is `amount=`, or the `debit=`/`credit=` pair when one column names
money out and another money in (`Debit Amt`, `Credit Amt`). A
row whose `amount=` cell is empty while such a column holds its figure is
refused naming the pair too. A role is
only filled when exactly one column claims it, so an export carrying both
`Description` and `Memo` reports the ambiguity — naming the role, the tied
columns, and a `--csv` line that resolves it — and leaves that
role unmapped rather than guessing. A tied payee or narration refuses the
import (exit **2**, nothing written or remembered) even when the other text
column was read: the rows that column leaves empty would be booked with no
text at all. For the same reason, a reading whose only text column is a payee
that some rows leave blank is refused while a column bea left unmapped holds
text on those rows (exit **2**, nothing written or remembered): the refusal
counts the rows, names those columns, and gives the `--csv` line that adds
`narration=`. An explicit `--csv` that writes rows with no payee and no
narration writes them, with a note counting them. The line names the column a bank usually
means: `Description` before `Memo` or `Details`, `Transaction Date` (or a
card export's `Trans. Date`, `Trans Date`, `Txn Date`, or Revolut's
`Started Date`) before `Post Date` (or Revolut's `Completed Date`). A Revolut
export is therefore refused with that ambiguity and the line
`--csv 'date=Started Date,amount=Amount,narration=Description,currency=Currency,status=State'`:
its `State` column is read as the status, so rows still `PENDING` or
`REVERTED` are left out.
`Description`-style headers map to `narration`; `Payee` and
`Merchant` map to `payee`. Besides English, bea reads the header names
dashboard Smart Import reads in its other languages (Bulgarian, Catalan,
Chinese, Dutch, French, German, Japanese, Korean, Persian, Portuguese,
Russian, Slovak, Spanish and Ukrainian), whatever their case or accents. A
Sparkasse export reads as
`--csv date=Buchungstag,amount=Betrag,payee=Beguenstigter/Zahlungspflichtiger,narration=Verwendungszweck,currency=Waehrung`,
and so do `Fecha`, `Concepto`, `Importe` and `Divisa`, `Date opération`,
`Libellé`, `Montant` and `Devise`, or `Datum`, `Omschrijving`, `Bedrag` and
`Munt`. ING (Netherlands) heads the shop or counterparty
`Naam / Omschrijving`, which maps to `payee`, so its export reads as
`--csv 'date=Datum,amount=Bedrag (EUR),payee=Naam / Omschrijving,narration=Mededelingen',delimiter=';'`;
its amounts carry no sign, so add `direction=Af Bij` to that line. A
Volksbank or Raiffeisenbank export that heads its direction `Soll/Haben`
reads as
`--csv 'date=Buchungstag,amount=Umsatz,payee=Zahlungsempfänger,narration=Vorgang/Verwendungszweck,currency=Währung',delimiter=';'`,
plus the `skip=` and `encoding=cp1252` its preamble and Latin-1 text need;
its `Umsatz` carries no sign either, so add `direction=Soll/Haben`. When
that column's header is blank, no `--csv` name reaches it, and the import
is refused with that mapping by position: `header=none`, the `skip=` one
past the header row, and `direction=` the blank column's number. A
transaction date beside a booking date (`Datum` and `Buchungstag`) is
ambiguous like `Transaction Date` beside `Post Date`, with the transaction
date in the example. Sparkasse's `Buchungstext`, which names the kind of
booking (`KARTENZAHLUNG`), is the narration only when no other column claims
it. DKB's `Zahlungsempfänger*in` is the payee, and beside it
`Zahlungspflichtige*r` maps to `payer=`. When a header is refused, the
`--csv` line to fill in keeps a currency column bea recognizes
(`currency=Moneda`), so the rows are not booked in the operating currency.
It also keeps the `encoding=`, `sign=`, `decimal=`, `delimiter=` and `skip=`
you typed: `--csv sign=ledger` on such a header is offered
`--csv date=COLUMN,amount=COLUMN,narration=COLUMN,sign=ledger`.
N26, which has no `Description` column, maps its
`Payment Reference` to `narration` and its `Partner Name` to `payee`.
`Payment Reference` is the narration only when no other column claims it, so
a Wise statement, which carries both, reads as
`--csv date=Date,amount=Amount,payee=Merchant,narration=Description,currency=Currency`
(only card rows fill `Merchant`). NAB heads its description
`Transaction Details`, which maps to `narration`, beside a `Merchant Name` it
fills for card purchases only. Lloyds's
`Debit Amount` and `Credit Amount` map as the `debit=`/`credit=` pair, and
Westpac's export, beside them, heads its description `Narrative`, so it reads
as `--csv 'date=Date,debit=Debit Amount,credit=Credit Amount,narration=Narrative'`.
Starling's `Counter Party` maps to `payee`, and its export has no description
column, so each row takes the payee alone. To keep the payment's reference as
the narration, pass
`--csv 'date=Date,amount=Amount (GBP),payee=Counter Party,narration=Reference'`.
`Reference` is no synonym, since other exports (American Express) use it for a
bank reference beside `Description`. NatWest, RBS and Ulster Bank head their
money `Value`, so their statements read as
`--csv date=Date,amount=Value,narration=Description`. `Value` is the amount
only when no other column claims it: a header with both `Amount` and `Value`
maps `Amount`. Up has no `Date` or `Amount` column, so its `Time`
(`2026-01-15T10:23:45+11:00`) is the date and its `Total (AUD)` the amount,
each only when no other column claims the role: Monzo's `Date` beside its
`Time` stays the date. Neither `Value` nor `Total` is the amount beside
columns naming money out and in, which stay the pair. Those exports also start every text cell with `'`, the guard
that keeps a spreadsheet from reading it as a number or formula. bea reads a
payee, payer or narration cell without one leading `'`, so `'BRITISH GAS` is
`BRITISH GAS` to `--rules`, the preview and the written entry, while an
apostrophe anywhere else (`McDonald's`) stays as written. An amount, debit or credit header may carry its
currency code or a symbol that names one in parentheses, so Apple Card's
`Amount (USD)`, N26's `Amount (EUR)` and `Amount (€)` map as the amount, and
the currency is then checked against each row's commodity (see the currency
rules under `--csv` above). A column whose values are only direction words
(Chase heads a DEBIT/CREDIT one `Details`) never claims `narration` or
`payee`, so Chase's checking export reads with `Description` as the narration.

`--date-format` is likewise read from the file when unset: bea keeps the one
`strptime` format that parses every date in the column. A column whose days
never pass the twelfth cannot distinguish `%m/%d/%Y` from `%d/%m/%Y`, and bea
says so instead of choosing quietly. Dotted dates are read day first, with a
four- or a two-digit year (`15.01.2026`, DKB's `15.01.26`), and so are dates
with the month's English abbreviation (`15 Jan 2026`, NAB's `15 Jan 26`); a
two-digit year reads as `%y` reads it, so `69` to `99` are the 1900s, as in
Smart Import.
A date cell that also gives the time of
day (`2026-03-01 09:15:00`, `2026-03-01T09:15:00Z`, `03/01/2026 09:15`) has
its date read the same way and its time read row by row: `T` or a space after
the date, `HH:MM` with optional seconds and a fraction of up to six digits, an
optional AM/PM, and an optional `Z`, `±HH`, `±HHMM` or `±HH:MM` offset. A
column that leaves a zero fraction out (`09:15:00`, then `18:40:12.25`, as
PostgreSQL and Python's `isoformat()` write) or whose hours-only offset changes
with daylight saving time (`-05`, then `-04`) therefore reads too. After a
space, the zone may be named instead, and each name reads as its fixed offset:
`UTC` and `GMT` as `+00:00`, and the North American names US exporters write,
`EST` `-05:00`, `EDT` `-04:00`, `CST` `-06:00`, `CDT` `-05:00`, `MST` `-07:00`,
`MDT` `-06:00`, `PST` `-08:00`, `PDT` `-07:00`, `AKST` `-09:00`, `AKDT`
`-08:00` and `HST` `-10:00`. A Cash App statement that writes `EST` in winter
and `EDT` from March (`2026-01-15 10:23:45 EST`) reads in one run, the same on
every computer. Any other name is refused at its row, naming the zone: write
it as an offset there. The format
read is printed as a flag (`--date-format '%Y-%m-%d %H:%M:%S'`) when one reads
every row; when none does, a note says each row's time was read on its own
and to leave `--date-format` unset, since a typed `--date-format` is always one
exact `strptime` format. A column that names its zone always gets that note:
`strptime`'s `%Z` reads only `UTC`, `GMT` and the computer's own zone names,
and keeps no offset. The row books on the date written in the cell, with
no time-zone conversion, and the entry keeps the time as `time` metadata
(`time: "09:15:00"`, `time: "09:15:00-05:00"`; see
[Duplicate decisions](#duplicate-decisions)). When an earlier export of
the same header and account proved its convention, bea reads a column whose
days never pass the twelfth that way and names
that file (`Read aug.csv day-first as jul.csv was (--date-format %d/%m/%Y)`),
as the remembered mapping below describes. When no known format reads the whole
column, the error names the row whose date ruled out the last one; correct
that cell or pass `--date-format`, for which the error spells an example from
that cell when one reads it and every row above it. A column that writes the
time on some rows and not on others, changes the separator before it, or
turns from day-first to month-first has no single format: it is refused at
the first row that differs, saying so, with no example. Anything read this
way is printed as the equivalent flags, so a wrong reading is visible in the
preview that writes nothing. An option you type always wins over one bea read or remembered.

An `id` column becomes `bank_id` metadata, so stable bank IDs deduplicate like
a Python importer's. Rows without one get the same `csv:sha256:` content hash
described under [Duplicate decisions](#duplicate-decisions), which also says what
happens to rows you imported before the bank added the column.

### Categorization rules (`--rules`)

A TOML rules file categorizes rows by regex over three fields — payee,
narration, then the category label (case-insensitive, with pattern and text
compared NFC-normalized, so a composed `café` matches a decomposed one, and
with a multi-line cell's CR/LF line breaks read as the single space the
preview shows); the first matching rule wins:

```toml
[[rule]]
match = "whole foods|trader joe"
account = "Expenses:Groceries"
```

See the bundled [rules example](examples/rules.toml). Each entry needs
`match` and `account`, and may also set `client` and `project`: non-empty
strings that every row the rule matches carries as transaction metadata
(`client: "acme"`), for reports by client or project. A bad regex, a file
without a `[[rule]]` list, any other table (a misspelled `[[rules]]`), any other
key in a rule (`field`, `flag`), or an empty `client` or `project` fails with
exit 2 naming the rule or the table, and nothing is written or remembered,
whether you typed `--rules` or bea remembered the file. An empty or whitespace-only `match` is refused, and
so is any pattern that matches empty text (a trailing `|` as in
`"whole foods|"`, `(cafe)?`), since it would match every row — write
`match = ".*"` for an explicit catch-all. A regex that uses a backslash goes
in single quotes, `match = '\bshell\b'` (or doubled, `"\\bshell\\b"`): TOML
reads `"\b"` as a backspace, and a `match` holding a control character is
refused.

A name copied from the statement often holds a character that a regex reads
otherwise. In `UBER *EATS` the `*` repeats the space before it, so a rule of
just that text never matches the row it was copied from. In a name, put a
backslash before each `\`, `*`, `+`, `?`, `^`, `$`, `|`, `(`, `)`, `[` and `{`,
in single quotes:

```toml
[[rule]]
match = 'UBER \*EATS'
account = "Expenses:Dining"
```

A `.` matches any character, the point included, so `HELP.UBER.COM` works as it
is, and `HELP\.UBER\.COM` is exact. Single quotes cannot hold an apostrophe: such
a name goes in double quotes, with each backslash doubled,
`match = "TST\\* JOE'S PIZZA"`.

The preview and `--apply` tell you of a rule that reads its own text otherwise, on
stderr and in the JSON `notes`, with a row that shows it and the line to paste
into the rules file:

```
Rule 1 (match 'UBER *EATS') does not match row 1, which holds that text: in a rule, `*` repeats the character before it or leaves it out. For the text itself, write match = 'UBER \*EATS'.
Rule 3 (match 'TST*') takes row 4, which does not hold that text: in a rule, `*` repeats the character before it or leaves it out. For the text itself, write match = 'TST\*'.
```

They go by the rows of the file: the text of the `match`, or of one of the names
it lists with `|`, has to stand in one of them. So a pattern such as `colou*r`
is not questioned, and a `TST*` that takes `PETSMART` is told only in a file
that also has a `TST*` row. A row that an earlier rule takes, or that a later
one books the same way, does not count. The first five rules get a note each,
and one more note numbers the others. The notes change nothing in the import.
A name that is no regex at all, such as `*STAR CAFE`, is refused like any bad
regex, and the refusal prints the line to write.

Rules beat a `category`
column, and also match its labels: a rule pattern matching a bank's own
label categorizes the row before the category column is considered. An
explicit `category=Column` mapping, or a `Category` header when unmapped,
categorizes rows the rules skip, but only when the value is a full account
name such as `Expenses:Groceries`. A bank's own label such as `Groceries`
is not an account; rows no rule matches join the review queue and the
preview says so once, naming the labels it saw. Rows nothing matches post to
`--default-account` with flag `!` — by default `Uncategorized` under the
ledger's expenses root, so `Expenses:Uncategorized` unless the ledger sets
`name_expenses` (`Aufwand:Uncategorized` for `"Aufwand"`) — while matched
rows carry `*`. The preview's `RULE` column names the winning pattern (or
the category value, or `unmatched`), and JSON rows carry the same value in
`rule`. List the categorization queue with
`bea list transaction --flag '!'`, categorize, and re-import only after
opening any missing accounts: a rule naming an account the ledger does not
open fails validation with the `bea add open` command to run (with a remembered
rules file, the row also says to change the name there if the account was renamed).

One rules file can serve every account of a ledger. A rule naming the
`--account` being imported could only post a row against its own source, so
that import leaves the rule out and says so in a note
(`Rule 3 (match 'card autopay') names Liabilities:CreditCard, the account being imported; it was not applied to this import, …`),
and its rows go to the rules after it, then the category column, then
`--default-account`. That is what lets both sides of a card payment share a
file: `payment thank you` → `Assets:Checking` categorizes the card export's
row, `card autopay` → `Liabilities:CreditCard` the checking export's, and the
second import finds the first one's entry as the other side of a transfer
(see [Duplicate decisions](#duplicate-decisions)).

Clear the queue with `bea update transaction`: point `--id` at a row's
import-id, at the bank's own ID the row was imported with (`TX-1001` for a
row written with `bank_id: "TX-1001"`), or at its `file:line` from
`--details`, preview the diff, and apply it. Only that entry's lines change, and its `import-id` stays, so the next
import of the export still skips it. The retargeted posting is aligned where `bea format` would put it, so a
formatted ledger stays formatted:

```bash
bea --file books/main.bean list transaction --flag '!' --details
export ID=$(bea --json --file books/main.bean list transaction --flag '!' | jq -r '.data[0].meta["import-id"]')
bea --file books/main.bean update transaction --id "$ID" --account Expenses:Dining --flag '*'
bea --file books/main.bean update transaction --id "$ID" --account Expenses:Dining --flag '*' --apply
bea --file books/main.bean list transaction --flag '!'
```

The row's own source is refused here as it is at import: moving the queue leg
onto the account the row was imported from would leave every posting there
and cancel out, so `bea update transaction` exits **2** and writes nothing.
An entry whose amounts do not cancel, such as euros bought with the dollars of
the same account, can move there.
For a longer queue, `bea update transactions --from queue.csv` applies a whole
`id,account,flag` mapping in one previewed write per file, rejecting such a
row while the others write; see [Updating directives](USAGE.md#updating-directives).

```bash
cat > category.csv <<'EOF'
Date,Description,Amount,Category
2026-08-05,Card purchase,-12.50,STARBUCKS
EOF
cat > category-rules.toml <<'EOF'
[[rule]]
match = "starbucks"
account = "Expenses:Dining"
EOF
bea --file books/main.bean import category.csv --csv date=Date,amount=Amount,narration=Description,category=Category --account Assets:Checking --rules category-rules.toml
```

Card and bank exports often carry a `Status` column (`Pending`/`Posted`), and
a pending charge often posts days later at another amount (a tip, a hold, a
currency conversion). Map that column with `status=Column`, as header
inference does for a `Status` header (or Revolut's `State`, when no `Status`
column is there), and a row whose status reads `Pending…`,
an authorization (`Authorized`, `Pre-authorized`, `Authorization`), a hold
(`Hold`, `Held`, `On-Hold`, `Temporary Hold`), `Processing`, `Not Posted`,
DKB's `Vorgemerkt` or Sparkasse's `Umsatz vorgemerkt` (map its `Info` column)
is left out; so is one that never posted (`Declined`, `Reverted`, `Failed`,
`Cancelled`, `Void`, `Rejected`), matched case-insensitively. The preview names
them ("Left out 1 pending row(s) (…); import them from the export they post
in", and a separate note for rows that never posted) and counts them in
`skipped_pending`. Those rows are not read for the date format either, so a
pending row's empty or `Pending` date cell never refuses the export. The posted
row then arrives once, in the next export. A blank status or a posted word
(`Posted`, `Completed`, `Cleared`, `Settled`, `Booked`, `Gebucht`,
`Umsatz gebucht` and the like) imports the row. Any other value is imported as
posted too, and the preview names it ("Column 'Status' holds 'Reservado', which
bea does not read as pending or posted; those rows are imported as posted"), so
a bank whose word for a hold bea does not know yet never books it twice in
silence. A mapping without `status=` imports pending rows as they are, and a
column that marks some rows pending (an English or German word above) is named
in a note suggesting `status=` for it; a date that will not parse on such a row
says so too.

The mapping is remembered per root ledger, CSV header row, and source account
(for a `header=none` mapping, per the file's shape instead: no header row and
its number of columns, so next month's export, whose first transaction
differs, still matches), along with the `--rules` path, `--default-account`, an explicit
`--date-format`, a delimiter you passed (`--delimiter` or `delimiter=`; a
detected one is re-detected for each file, and a remembered one that no longer
reads the header gives way to detection with a note), and the `encoding=`,
`decimal=`, `skip=` and `header=none` you passed — but never `sign=`, which a
different file always needs passed explicitly. The one exception keeps a preview honest: after
`sign=ledger`, a flag-free `--apply` of the byte-identical file re-applies it
and says so; another file sharing the header is read bank-signed, with a note
naming the file that used `sign=ledger`. Each file keeps its own sign, so
previewing next month's export with the same header leaves this month's
`sign=ledger` in place. Previewing a file again without it drops only that
file's. Editing the file re-hashes it — the same name with changed bytes, as
when a pending row is deleted — and a flag-free run then refuses until the
sign is passed again, rather than replay a sign chosen for other bytes or
read the file bank-signed. A `--csv` that carries only keys —
`--csv sign=ledger`, `--csv encoding=cp1252`, `--csv delimiter=';'`,
`--csv decimal=comma`, `--csv skip=3` — applies them
on top of the mapping remembered for that header and account, keeping its
columns, rules, default account and date format; it infers from the header only
when nothing is remembered. Once the run succeeds, those keys are remembered as
in a whole mapping, `sign=` for its file only: the next month's export is read
with them too, until you type the other value (`decimal=point`, `skip=0`).
A `skip=` typed later does not lose the exports without those lines: a file the
remembered `skip=` does not fit is read with one that read this header row
before, with a note. With `header=none` there is no header row to find, so a
note says when the skip leaves out a line that reads as a transaction. When
only one account uses those headers, the next import needs no flags. If checking and savings exports share headers, their mappings are
kept separately and subsequent previews and applies require
`--account ACCOUNT`; bea refuses to choose between them. Lines above the
header row tell two accounts apart only when no `skip=` has read both. An
account whose exports a [Python importer](#a-python-importer---config) reads counts as well,
and [one that was renamed or replaced](#a-renamed-or-replaced-account) does not.
Always specify
`--account` when importing from a new account, since headers alone cannot
identify a bank account. A run whose `--account` or `--default-account` the
ledger does not open is not remembered — it says so — so a typo never becomes a
second account for the header. NFC and NFD account spellings use the same
guard, and saved source and default account names use NFC.
To forget settings already remembered, delete
the ledger's record in `importers/` under the configuration directory; the
"matches multiple source accounts" refusal names its path. For example:
`bea import checking.csv --account Assets:Checking --apply`.
For a remembered mapping, human output reports
`Using remembered settings for <file>` (or `Using settings remembered from
<seeding file> for <file>`) listing every setting it supplied as flags that paste
back: one `--csv` carrying the columns and any `encoding=`, then `--account`
and the rest. A date format read from the file is no remembered setting: its
own note names it (`Read the date format from <file>: --date-format …`), and
the line pasted back reads it again the same way. JSON reports
`config_source` `remembered --csv` plus a `remembered` object with the same
fields (`null` when the run used no memory); its `date_format` is the remembered
`--date-format`, `null` when the format was read from the file, and the
top-level `date_format` is the one in force. A successful explicit `--csv`
preview or apply replaces the remembered settings; settings it drops are named,
never silently discarded. A remembered `--date-format` the refresh does not
repeat is kept when the new file's dates read the same way, and named as
discarded otherwise. An option typed on a run that used the remembered
mapping — `--date-format`, `--rules`, `--default-account`, `--delimiter`, or
`--csv` keys alone — is saved with it once that run succeeds. The run says so,
with the value it replaced
(`Updated remembered settings for <file>: --csv decimal=comma (was decimal=point)`),
so a flag-free `--apply` writes the rows the last preview showed. Failed runs leave the saved settings unchanged,
including an apply rejected for review with exit 4. A successful preview can
remember its mapping even when some rows need review. Only a `--date-format`
you passed is remembered as a setting, and even that is re-validated per file:
when the new export unambiguously uses another convention, the import refuses
and names the expected format, since two
exports can share a header row without sharing a date convention. Without one,
the mapping keeps the format the latest export with a day past the twelfth
proved, and that file's name, only as a tie-breaker: a later export of that header and account
whose days never pass the twelfth is read the same way, with a note naming
that file, so a day-first bank's mid-month export is not booked month-first. A
later export whose dates prove another convention is read as they prove, with
a note that the convention changed, and becomes the one later ties follow. A
remembered `encoding=cp1252` or `encoding=latin-1` is re-validated the same
way: a later file that is valid UTF-8 with accented or other non-ASCII text is
read as UTF-8 for that run, with a note, and the remembered encoding stays
saved for files that are not UTF-8. Reusing either legacy codec for non-UTF-8
text emits an uncertainty note before importing, also included in JSON
`notes`: confirm the export's encoding explicitly or re-save it as UTF-8.
The stored mapping stays unchanged. An explicit encoding for the current
run remains authoritative, and ASCII needs no uncertainty note. A changed
header row matches nothing remembered, and bea falls back to reading that
header directly.

A mistake in the remembered `--rules` file (a missing quote, a bad regex, an
unknown key, text that is not UTF-8) stops the import with exit **2**, as it does
for a file you type, and so does a file you may not read. Nothing is written and
the path stays remembered: fix the file and run the same command again. The
message says where the mistake is and gives the flags that import without the
rules; that run forgets the file, and says so, until you pass `--rules` again.
A remembered path with no file left (deleted, moved, on a drive that is not
connected, or a folder or a pipe by now) does not stop the import. It runs
without rules, a note names the path, and a successful preview or apply forgets
it: pass `--rules` once to use the file again.

Remembered settings live in `importers/` under the config directory. When
that directory cannot be read (wrong modes after a restore, or left
root-owned by a privileged run), the import still runs on the options you
typed or falls back to built-in CSV or OFX handling, with a
stderr note (`Cannot read remembered import settings in <directory>`) that is
also in the JSON `notes`, and that run is not remembered. When it cannot be
written (a read-only config directory in a container or sandbox), the import
still succeeds and says what to pass next time — `Could not remember the
column mapping: <reason>. Pass --csv on the next import.`, or `Could not
remember the importer path: <reason>. Pass --config on the next import.` — on
stderr and in the JSON `notes` alike.
A remembered importer record with invalid JSON or a missing or invalid
`config` path selects nothing, just like an importer that was moved
away. The note (`The remembered importer record <file> is not valid; ignoring
it.`) names the file, and the built-in CSV or OFX handling applies.
A record bea cannot read (wrong mode) still stops a flag-free import, since it
may name the importer the ledger relies on. The refusal names the file. Make
it readable or delete it, or choose for that run with `--config FILE`,
`--csv auto`, or `--ofx --account ACCOUNT` for an OFX file.

### A renamed or replaced account

Remembered settings name an account as it was when they were saved. After it is
renamed in the ledger, or closed because the bank replaced a card, a flag-free
import stops with exit **2** and writes nothing. It asks for the account the
export belongs to now, and names it when the ledger shows where the entries
imported under the old name went. Pass it once:

```bash norun
# After Assets:Checking became Assets:Chase:Checking in the ledger.
bea --file books/main.bean import february.csv --account Assets:Chase:Checking
bea --file books/main.bean import march.csv --apply
```

The first `--account` that has no settings of its own for the header row takes
over those of the one account there that the ledger no longer opens or has
closed: its columns, `--rules`, `--default-account` and date format. bea does
not ask whether the new account is at the same bank; a note says whose settings
it took and lists them, and `--csv auto --account ACCOUNT` starts without them.
Nothing is taken over from an account whose imported entries are on a third
one, nor when several accounts are gone and nothing tells which of them this
one was. A note then names their rules files.

Rows of that export that were imported under the old name already are possible
duplicates. The reason names their entries, and `--duplicates skip` leaves them
out ([Duplicate decisions](#duplicate-decisions)). So are the rows of a card
that this one [replaced](#rows-of-the-account-it-replaced).

Later imports need no flags. An account that is not open in the ledger, or was
closed before the file's first row, does not count among those that share a
header row. The exception is a missing account that nothing ties to the one
left: that one may be a second account at the same bank, so bea still asks for
`--account`. The settings of the old name stay in the record, in case the
ledger opens it again.

Blocked rows ask for a remembered `--default-account` that is gone by its flag.
When a `--config` importer still posts to an account the ledger has dropped,
change the name in the importer. When part of the ledger did not load, bea
cannot tell a missing account from an unread one, and takes nothing over.

### Rows of the account it replaced

The first download of a new card or account number often lists the old one's
rows as well. The ledger has them on the old account, and the transaction that
moved its balance brought their sum to the new one:

```beancount
2026-02-01 * "Card replaced"
  Liabilities:Card      96.85 USD
  Liabilities:NewCard  -96.85 USD
```

bea looks for those rows on the old account. One that is there is a possible
duplicate. The reason names its entry and the transaction that moved the balance,
and `--duplicates skip` leaves it out and imports the rest. Do not re-date the
new account's `open` for such rows. If you did, they are still possible
duplicates, and `include` would now count them twice. Before the `open`,
`include` shows them `blocked`, because the ledger cannot take them there. The
reason then says how to record one that is a purchase of the new account's own.

An account counts as the old one when it was closed, or when the new account
began with the transaction that took its balance. After that the old one can
have one more entry, such as a late fee, or a small rest that stayed there.
Any other account is in use, even if it came to 0: a card that is paid in full
each month does, and so does a payment provider after each payout. Its rows are
held back only when the file repeats them.

bea knows that the new account began there when its `open` is dated after the
old account's first entry, or once its own rows were imported. If a card was
replaced twice, both older cards count. So does a closed account under the same
root (`Assets` or `Liabilities`) whose rows the file repeats: a card paid off
before it was replaced moved no balance. For a row before the new account's
`open`, bea looks at every asset and liability account.

An entry there is the row when it has the row's bank ID, was imported from the
row, or has its date, amount and text. An entry you typed in other words, or up
to a week away, is the row when the whole balance of an old account moved or the
file repeats that account's rows. An entry answers for one row. When the file
lists the transfer between the two accounts from both sides, both rows are
possible duplicates of it. If the other account is in use and the file does not
repeat its rows, only the side that came here is one: money that is passed on
the day it comes, such as an owner's draw after a payout, looks like the other.

After the new account's `open`, both cards can be in use. There a row is held
back only if the file repeats the old account's rows: more than half of the
entries the ledger has there on the file's days, and not just one that is alike
by chance. So a coffee on the new card is new beside the same coffee on the old
one. If the old card's balance came here later, a note names the two.

One equal row on an account still in use proves nothing, as a bank charges the
same fee to two accounts. The file repeats such an account's rows only when the
amounts they share outnumber those the file lacks by two, and a row has the text
or ID of its entry. Entries you typed in other words are enough if all the
account held moved here, and once. One equal row is a possible duplicate only
before an `open` that you dated yourself, since the ledger says that the new
account did not exist yet. If the rows held back are the new account's own after
all, `--duplicates include` writes them.

A row that is on neither account stays `blocked`, and the reason says what the
balance that moved makes of it. If that balance counts the row, record it on the
old account with the command shown: that account is then left at 0. If it does
not, re-date the new account's `open`, and the import adds the row to the
balance here. When the ledger does not show which, the reason names both. Once
the `open` is older than the row, the row is new, and a note names it if the old
account is not left at 0.

A row can also be the new account's own from before its `open`, and only you can
tell. Then leave the old accounts as they are, and re-date the `open` to the day
the reason names. If the reason asks you to close an old account first, do that
too: nothing but that `open` told bea that the account ended, and its rows would
be new.

Close the old account with `bea add close`: that always counts. Without it, bea
cannot tell that a card was replaced from a single row, or from the two sides of
the transfer alone, if the new card was used before the balance moved or the old
one had two or more entries since. A note names such a single row, and the side
that left the old card is new. A balance that moved over a third account, such as
`Equity:Transfers`, needs the `close` too.

## OFX without an importer (`--ofx`)

An OFX or QFX export — the format banks offer beside CSV — imports with no
Python importer either. bea detects `.ofx`/`.qfx` files (and OFX content under
any suffix) and parses their statements with the OFX importer Beangulp ships
as an example, so preview, duplicate matching, `--rules`, validation, diff,
and `--apply` behave exactly as for CSV. Parsing needs Beangulp in the
managed engine: `bea engine enable beangulp` once, and the import refuses
with that hint until it is enabled.

```bash norun
# Needs 'bea engine enable beangulp'.
bea --file books/main.bean import statement.ofx --account Assets:Checking
bea --file books/main.bean import statement.ofx --apply
```

The first import previews every row; the account is remembered per OFX bank
and account id (`BANKID` with `ACCTID`; a card statement has no bank), so
`--apply` re-runs flag-free, as does next month's export from the same
account. A mapping remembered for the same account number at another bank is
not reused, and one saved before bea recorded the bank needs `--account` once.
After the ledger renames or closes the account, `--account` with its successor
[takes the settings over](#a-renamed-or-replaced-account); `--ofx --account ACCOUNT` starts without them. `--rules` match the statement text (merchant name, memo, and type
joined with ` / `), `--default-account` catches the rest, and unmatched rows
post to `<expenses root>:Uncategorized` with flag `!` for the review queue —
the same mapping the CSV path uses. In a ledger that also keeps Python
importers, an importer that recognizes the file reads it unless you pass
`--ofx`. bea remembers that choice for the bank account;
[the importer section](#a-python-importer---config) says who reads a file
without flags.

The file is decoded as its header says, never per the locale: an OFX 1.x
`CHARSET` code page (`1252`, `ISO-8859-1` or `8859-1`), or the `ENCODING`
(`UTF-8`, which OFX 1.0.2 spells `UNICODE`, or `USASCII`) when `CHARSET` is
`NONE` or missing, and an OFX 2.x file's XML prolog. An encoding bea cannot
read, or a byte the declared one does not allow, is refused rather than
guessed.

Each statement row posts its amount with the sign the file states, dated per
`DTPOSTED`. A comma radix point, which OFX allows and many European banks
write (`-42,50`), reads as a decimal point; an amount with digit grouping
(`1.234,56`), which OFX forbids, is refused naming the row. `1,234` (a comma
before exactly three digits) could be either: it reads as 1.234 when another
amount in the file has a comma radix point, is refused as grouping when the
others use a period (`-42.50`), and otherwise is refused naming the row and
both readings. Its mirror `2.000` reads as 2.000, since a period is OFX's own
radix point, unless another amount in the file has a comma radix point
(`-42,50`): then the period groups thousands and the amount is refused. A
`NaN` or `Infinity` amount is refused as not a number. A `--config`
importer built on Beangulp's OFX example does not do this: it reads amounts
with Beancount's `D`, which drops commas and books `-42,50` as `-4250`, so
such an importer must rewrite the comma itself. A row's `FITID` becomes `import-id: "ofx:<FITID>"`; a row without
one gets an `ofx:sha256:` content-hash import-id and a preview note saying so.
A card row often also states `DTUSER`, the day of the purchase, days before
it posted. When it falls on another day than `DTPOSTED`, the written entry
keeps the `DTPOSTED` date and records the purchase day as metadata,
`dtuser: 2025-01-31`, and duplicate matching reads it both ways. An entry
already in the ledger on the `DTUSER` day with the row's payee or narration
and source amount is a possible duplicate, as it would be on the `DTPOSTED`
day, and the reason names both dates. So a purchase already booked from the
card's CSV export (dated by its purchase-date column) or from a receipt is not
booked again from the card's QFX: `--apply` exits **4** until `--duplicates
skip` or `include` decides. Another row of the same statement never counts
this way. The other order holds too: a row of any later import, such as the
card's CSV, dated on an entry's `dtuser` day with its payee or narration and
source amount is a possible duplicate of that entry. An entry imported from
a QFX before `bea` recorded `dtuser` carries none, so only its `DTPOSTED` day
counts.
A file mixing several account ids is refused — import one account per run, or
use `--config` with one importer per account — as is a file holding no bank
or credit-card transactions. A file holding an investment statement
(`INVSTMTRS`) is refused before anything is written, even when its cash
deposits and withdrawals carry bank-style rows: imported alone they would
leave out its trades and income, so investment statements need a Python
importer.
Ledger balances are ignored: no `Balance` directive is emitted. A bank
correction record — a row carrying `CORRECTACTION` (`REPLACE` or `DELETE`) and
the `CORRECTFITID` it corrects — is refused before anything is written, naming
the row: bea does not apply corrections, so reconcile it by hand or drop it from
the file and import the rest. So is a row whose own `CURRENCY` aggregate states
its amount in another currency at a `CURRATE`: bea does not convert it, and
would otherwise book it in the statement's currency. A row carrying
`ORIGCURRENCY` (an amount already converted) imports as usual.

Synthetic samples live beside the other examples: [checking.ofx](examples/checking.ofx)
(a checking account), [credit-card.qfx](examples/credit-card.qfx) (a credit card),
[multi-currency.ofx](examples/multi-currency.ofx) (one account, a USD and a EUR
statement, in OFX 2.x form), and [fitid-collision.ofx](examples/fitid-collision.ofx)
(one `FITID` reused on two different rows, which preview as a conflict). All ids,
names, and amounts in them are invented.

## A Python importer (`--config`)

For formats the column mapping cannot express, `bea import` calls configured
importers using the modern
[Beangulp interface](https://github.com/beancount/beangulp/blob/master/beangulp/importer.py):
`identify(filepath)`, `account(filepath)`, and `extract(filepath, existing)`.
The importer owns bank-specific parsing and categorization. The importer must
supply explicit amounts on source-account postings so duplicate matching uses
actual bank amounts.
`account()` names the source account: either an account every transaction row
posts to, or a parent of one, as a brokerage importer that returns
`Assets:Broker` and posts to `Assets:Broker:Cash` and `Assets:Broker:HOOL`
does. A row's source postings are the ones to that exact account when it has
any, otherwise every posting under it. A row with neither stops the import
(exit 1, nothing written) with the accounts it does post to.

```bash norun
# Needs a Python importer file; the runnable example below provides one.
bea --file books/main.bean import statement.csv --config importers.py
bea --file books/main.bean import statement.csv --apply
```

The Python configuration must export `CONFIG = [importer, ...]`. A Beangulp
ingest script that keeps its list under another name, as
`beangulp.Ingest(importers)()` does, is refused (exit 2) with the line to add,
`CONFIG = importers`; one that builds the list inside the `Ingest(...)` call
is told to bind it to `CONFIG` at module level. An import
executes this Python file, so select a trusted configuration with `--config`.
After a successful run, bea remembers that selection per root ledger, so the
`--apply` above needs no `--config`.

Without flags, a CSV is read the way that same file was last read, or else the
way its header row was last read with `--csv` or `--config`; when the header row
belongs to more than one account, bea refuses (exit 2) and names what to type
for each. A preview counts, so `--apply` writes the entries it showed. A header
row that neither flag has read goes to the importer this ledger remembers, and
so does a file that is neither CSV nor OFX. In detail:

- For the same account the last explicit choice wins, and a run that changes
  it says so: after `--config`, that account's next exports go to the importer
  and the column mapping is kept but not used; after `--csv`, they go to the
  mapping again.
- When the importer reads checking and a `--csv` mapping reads the card's
  exports with the same header row, pass `--config importers.py` for checking
  and `--account Liabilities:Card` for the card, on previews and applies alike.
  One importer that reads several accounts tells them apart itself.
- A run that failed or was refused changes nothing. When no header row can be
  found in the file, bea remembers the importer alone.
- bea 0.5.0 and earlier saved the importer without the header rows it read.
  Beside such a record a remembered mapping is still used, and the run says
  that the importer may be the later choice until one `--csv` or `--config`
  run settles it for that header row.

An OFX or QFX file without flags is read the way that same file was last read,
or else the way you last chose for its bank account by typing `--ofx` or
`--config`. Until you choose, the importer this ledger remembers reads the
account if it recognizes the file, and otherwise bea reads it with the account
and rules it remembers, so an importer for your broker leaves your bank's files
alone. In detail:

- A run that changes who reads an account says so and prints the flags to go
  back. The two ways can give a row other words and another import ID, so
  compare a download that overlaps one read the other way.
- When the importer recognizes the file and bea also remembers settings for the
  account, the importer reads it, and the run prints the flags for either way.
- When the importer does not recognize the file and bea remembers nothing for
  the account, the import is refused (exit 2) with the flags to type, such as
  `--ofx --account ACCOUNT`.
- Only an importer reads a file of several accounts or an investment statement.

Both the importer's path and a `--csv` mapping
belong to the ledger file, not to the spelling typed for it: on a
case-insensitive volume `Books/main.bean` and `books/main.bean` share one
memory. An explicit `--config` overrides it. Older saved paths need one
successful run with `--config` to record your selection. Without an explicit
or previously confirmed selection, bea uses its built-in OFX or CSV handling.
A saved path whose file has since been moved or deleted is ignored with a
stderr note (`The remembered importer <path> is missing; ignoring it.`), and the
run falls back to built-in handling: a mapping remembered for the same account,
or the header row.
Human output reports `Using importers from <path> (<source>)` on stderr. The
source is `--config` or `remembered`. JSON
includes the path in `config` and its source in `config_source`.
The importer chooses the account and categories itself, so `--account`,
`--rules`, `--default-account`, `--date-format` and `--delimiter` are refused
(exit 2) on a run that resolves to a Python importer, including a remembered
one. Pass `--csv` with them to read the file by its header
row instead, or `--ofx` for an OFX file; the refusal prints the flags to type.
If multiple importers recognize the export, select one with `--importer NAME`.
Importers that share a name, such as two instances of one class configured for
different accounts, are listed as `NAME#1`, `NAME#2` in `CONFIG` order with the
account each files under; pass that selector, or give each importer a distinct
`name`. A declared name keeps priority, so a selector another importer already
declares as its name is skipped: beside an importer named `bank#1`, two `bank`
importers are listed as `bank#2` and `bank#3`.
An unknown name lists the available importer names; a recognized name whose
importer rejects the file reports that separately.
`--importer` names a Python importer only: on a run that resolves to the column
mapping (`--csv`, the header row, or a remembered mapping) it is refused (exit
2) rather than ignored.
The configuration can import sibling modules. It runs as a script, so import
them by plain name (`import helper`), not relatively; a wrong name or a relative
import is reported as `Importer failed (ImportError)`, and only a module that
cannot be found is reported as a missing engine dependency. Importer output — including what a child
process it runs prints — is captured in the preview's `importer_output` field
so it does not corrupt JSON. If the importer then raises, what it printed first
is kept: human output shows it on stderr ahead of the error, and JSON carries
it as `error.result.importer_output`.
A configuration that calls `sys.exit` — a Beangulp ingest script whose
`beangulp.Ingest(...)()` is not under `if __name__ == "__main__":` — is
reported the same way, as `Importer failed (SystemExit: N)` with that hint and
exit 1, before anything is written.
The importer's own duplicate rule is honored, as `bea ingest extract -e`
honors it. When the importer overrides Beangulp's `cmp()` or `deduplicate()`
(or, not subclassing `beangulp.Importer`, has a `deduplicate()` of its own),
bea calls `deduplicate(entries, existing)` on the extracted rows. A row it
marks with `__duplicate__` metadata, or that `extract()` marked itself (as a
`self.deduplicate(...)` call inside it does), is a
[possible duplicate](#duplicate-decisions): "The duplicate rule of importer
NAME matches the entry at FILE:LINE", or, for a mark of `True`, a reason
naming no entry. bea cannot check that rule, so the row is never skipped as
exact: `--apply` exits **4** until `--duplicates skip` leaves it out or
`include` books it. An exact `import-id` or bank-ID match still takes
precedence, and the mark itself is never written. For an importer that leaves
both hooks alone, Beangulp's default comparator is not run: it pairs
different payees with the same amount within two days, which bea's own
matching rules out. A `deduplicate()` that raises or exits stops the import
(exit 1, nothing written), naming that method.

An importer may return `balance` and `pad` entries beside its transactions. A
statement prints what a card or loan owes as a positive number, and Beancount
holds liability and income balances negative, so return `-520.00 USD` for
520.00 owed. A pad makes the wrong sign pass Beancount's check. When an
importer returns `balance Liabilities:Card 520.00 USD` for a card that holds
-520.00 USD, and a pad it returns too, or one already waiting in the ledger,
would make up the difference, the row is `invalid`, as `bea add balance`
refuses it. The reason names the pad, the 1040.00 USD it would insert, and the
figure to return instead. `--apply` exits **1** and writes nothing. What the
card holds counts the ledger and every row of this import dated before the
assertion. When only the assertion day's own rows reach the figure, as for a
closing balance, the reason gives the following day's date as well. A `pad` row
left with nothing else to fill is `invalid` with it. When a pad takes an account
that holds a negative balance, or nothing, to any other positive figure, the
row is written, because that may be a real credit. Its `reason` then says how an
amount owed is asserted, and `validation_warnings` repeats it.

Return a statement's closing balance dated the day after its last day, without a
pad: Beancount checks a `balance` at the start of its day, before that day's
transactions. When a pad would make up exactly what the account's transactions
of the assertion's own day come to, from this import or the ledger, it would
count them twice, so the row is `invalid` on any account. The reason names the
pad, the amount it would insert and the following day's date to return. A pad
that fills any other gap is written.

Return the rows of each date in the order of trading. Beancount books them in the
order in which they stand, and many brokers list the newest row first: the sale
of shares for the tax of a vest then stands above the vest, and a day trade reads
as a short that its purchase covers, with the gain in no report. bea writes the
rows as the importer returns them, except where such a file does not book, or
books a sale with a gain as a short. The rows of that date and commodity are then
written in the order in which they book, and a note says so: `Some rows are
written in another order than the file lists them, since a row that gives units up
has to stand below the one that brings them in: rows 2, 1 of 2026-05-15.` The
diff shows them as they are written. The table, the row numbers and each
`import-id` stay those of the file, so the same rows are exact duplicates next
month, in either order.

This is done only where every order that books gives each sale the same lot. Two
purchases and a `{}` sale of one day, newest first, can book either way, so the
import is refused (exit **1**, nothing written) with those rows named: list them
in the order of trading (`entries.reverse()` in the importer), or name the lot of
each sale by its cost and date. A file that books as it is listed is written so.

`bea ingest extract`, like Beangulp's own `generate` and `test` for golden files,
sorts what the importer returns: by date, and the rows of one date by their line in
the file. So `entries.reverse()` changes nothing there, and the sale is printed above
its purchase. Beangulp lets an importer sort its own entries, and this method keeps
the rows of one date as `extract()` returns them:

```python norun
from beancount.core import data  # at the top of the file

def sort(self, entries, reverse=False):  # in the importer's class
    entries.sort(key=lambda entry: data.entry_sortkey(entry)[:2], reverse=reverse)
```

`extract()` then has to return each day's rows in the order of trading. What that
takes depends on how the file lists them:

- **The newest row first throughout:** end `extract()` with `entries.reverse()`, or
  set `order = csvbase.Order.DESCENDING` in a `csvbase.Importer`. Where one row makes
  several entries, go through the rows backwards instead.
- **The newest day first, but the rows of each day in order:** return them as the
  file has them, or set `order = csvbase.Order.ASCENDING`.

With this method, always set `order` in a `csvbase.Importer`, and add the method to
the class that declares the columns. Without `order`, csvbase compares the first and
the last date of the first file that it reads. It then leaves a file of one day as it
is, and in a file of the second kind it turns the rows of each day round. Where one
importer wraps another, as `beangulp.Adapter(Bank(...))` does, the method belongs to
the outer one, since Beangulp asks only that.

`bea import` does not call `sort`, so what it writes stays the same. Golden files that
were written before keep the old order: `test` fails until you write them again with
`generate --force`. Only rows of one date may have moved in them.

Shares bought or sold carry a cost: pass a Beancount `CostSpec` with the cost per
unit, the total, or the lot's date, as the file states it. With a total alone, such
as `CostSpec(None, D("2400.00"), "USD", None, None, None)` for a sale of 20 shares,
bea writes `{0 # 2400.00 USD}`, which is the lot at 120.00 USD a share. A total
that is rounded, or that covers several lots, is no single lot's cost. bea then
writes `{# 6700.00 USD}`, which leaves the choice to the account's booking method,
but only if the lots that it takes cost the stated total to within a cent for each
lot. If they do not, the import is refused (exit **1**, nothing written), and the
message says what the ledger shows: the `CostSpec` needs the lot's date, or the lot
was bought at another cost. Leave both numbers out where the file states no cost,
since 0 means that the shares were free.

On a purchase, do with a fee what your broker does, since a later sale looks for the
lot at the broker's cost basis. If the basis counts the fee, give the cost with it. If
not, give the fee a posting of its own. A purchase is refused where its cost and its
other postings do not add up to zero.

A row that is not a transaction has no payee or source amount, so the preview
table shows the directive itself: `balance Liabilities:Card 520.00 USD`.

For importer exceptions, put `--debug` before the command to see the traceback:

```bash norun
# Needs a Python importer file; shows where a traceback would appear.
bea --debug --file books/main.bean import statement.csv --config importers.py
```

With `--json --debug`, the traceback is a string in `error.traceback`; stderr
remains one JSON object and stdout stays empty on failure.

## A runnable example

The bundled [CSV example](examples/csv_importers.py) uses only the standard
library and Beancount, so it runs in the Homebrew installation without extras.
Its input is a categorized export with a signed checking-account amount.
From a CLI source checkout, run:

```bash
bea --no-input init books-py --currency USD --date 2026-08-01
cat > bank.csv <<'EOF'
Date,Payee,Narration,Amount,Currency,Category,BankID
2026-08-02,Cafe,Coffee,-5.25,USD,Expenses:Dining,bank-001
2026-08-03,Employer,Salary,1000,USD,Income:Salary,bank-002
EOF
bea --file books-py/main.bean import bank.csv --config docs/examples/csv_importers.py
bea --file books-py/main.bean import bank.csv --config docs/examples/csv_importers.py --apply
bea --file books-py/main.bean check
```

For a bank's native CSV, try [`--csv`](#csv-without-an-importer---csv)
first; for OFX/QFX, try [`--ofx`](#ofx-without-an-importer---ofx) first; for
QIF, or a CSV the mapping cannot express, use an importer for that exact
format.
The sample is a configuration example, not a universal bank parser. Legacy
Beancount v2 importers that take a `FileMemo` need Beangulp's `Adapter` in the
configuration; the CLI calls the current interface directly. `Adapter` accepts
only a `beangulp.importer.ImporterProtocol` subclass: a `beangulp.Importer`
whose `name` is a plain method needs `@property` instead, and the refusal says
which applies. Every `CONFIG` entry must be an importer instance with
`identify`, `account` and `extract` methods; `None`, a string or a factory
function is refused by its position before any importer runs.

## Duplicate decisions

`bea import` follows the [`import-id` convention](../../skills/beancount-import/references/dedup.md),
so entries written by the CLI and by the `beancount-import` / `beancount-migrate`
skills deduplicate against each other: the ledger itself is the dedup database.

- A stable transaction ID is strong evidence. By default the CLI checks
  transaction metadata `bank_id`, `fitid`, `transaction_id`, and `imported_id`,
  scoped to the importer's source account, and always checks `import-id` and
  `import-id-2`. Use repeated `--id-key KEY` options to replace the native-ID
  list for your importer (a custom key uses its own name as the namespace).
  `--id-key id` is accepted in any case (`ID`, `Id`) as an alias for `bank_id`,
  the canonical key the `--csv` path writes, and a `--csv` mapping with `id=`
  keeps `bank_id` in the list whatever keys you name, so `--id-key` never
  silently disables bank-ID dedupe. A default key spelled in a way no metadata
  key can be folds to it (`FITID` is `fitid`). A legal key is used as typed,
  camelCase included (`fitId`, `bank_ID`). A metadata key needs at least two
  ASCII characters: a lowercase letter followed by letters (either case),
  digits, `-` or `_`. Any other key that cannot be a metadata key (including an
  empty or single-character key, or one not starting lowercase) exits **2**
  before the ledger is read or the importer runs.
  IDs must be stable and unique within that account. A transfer written by
  importing one account (its first posting) keeps that account's ID even
  though it also posts to the other account; its `import-id-2`, when it has
  one, is the other account's own ID and matches that account's row exactly.
  A first posting to `--account` or any account under it is the importer's
  own, so a brokerage trade that lists `Assets:Broker:HOOL` first re-imports
  under `Assets:Broker` as a duplicate. Importing the other account never
  takes that ID for one of its own rows. When the row has the same amount
  within a week, it is a possible duplicate ("on the other side of a transfer
  from …"), for banks that give both legs one reference; otherwise it is new.
  An exact match is skipped;
  reused native IDs with different source amounts or commodities are conflicts
  requiring review. Source amounts compare however either side groups them
  into postings: a `-104 USD` withdrawal matches `-100 USD` and `-4 USD`, and a
  written `-4 HOOL` lot reduction matches a statement's `-1` and `-3` fills
  of it, provided each unit moves for the same account, in the same direction,
  at the same price and from a lot both sides agree on. A price or cost on the
  booked posting does not matter to a row that states none, and a bank's rows
  state none: `-1000.00 USD` is the row of the entry you typed as
  `-1000.00 USD @@ 920.00 EUR`, with an ID or without one (a possible
  duplicate, below). A row that does state one, from a Python importer, is
  compared with it ([to the cent](#shares-and-rates-in-duplicate-decisions)).
  An ID repeated within one export with different data is a
  conflict too; it names the ID and the earlier row of the import, and the fix
  is in the source file rather than the ledger: in an OFX file, one of the
  `<STMTTRN>` rows sharing the `FITID` the refusal names. An ID repeated within one export with the
  same amount on another date — a monthly autopay reusing one
  reference — is a possible duplicate naming the earlier row, never a silent
  skip: unless the reason names another entry the row repeats, choose
  `--duplicates include` to keep both, or map that column to something other
  than `id`. A same-day repeat that differs only in its description is still one
  transaction and is written once. The same holds across exports, where a
  monthly autopay arrives one month per file. A ledger entry under the row's
  native ID with the same source amounts, dated a week or more from it, is a
  possible duplicate naming that date, never a silent skip; at different
  amounts it is the conflict above, on any date. A re-import is matched to the entry under that ID
  dated nearest the row among those with its source amounts, so January's row is January's duplicate
  even when February's amount under the same reference differs; it is a conflict only when no entry
  under the ID has the row's amounts. A reused reference, within one export or across exports, does not
  say which entry the row is. So when the row also repeats another entry, on its own date or as the other
  side of a transfer (below), the possible duplicate names that entry first and then the reused ID. When
  the two are one transaction, choose `--duplicates skip`: `include` would book it twice. Payee, narration, date, flag, and counter-account edits to an entry already in the ledger do
  not change that identity (generated ids: see below). For a native ID, a date
  moved by less than a week still matches. The preview's `ID` column names each row's
  identifier source: `bank` for a bank column, `hash` for a content hash, or
  `importer` for an `import-id` the importer supplied.
- A line listed twice, as in a file joined from two overlapping downloads, is an
  exact duplicate of its first row: "Repeats row 1 of this import". The two
  share an ID from the bank or the importer, the date, the amount and the text.
  It does not matter whether the first row is written: `--duplicates skip`
  leaves out a transfer's other side and the line that repeats it. A row that
  shares only the ID with a row left out is another transaction, and is new.
  When the ledger holds two transfers of one day under the ID, two such lines
  are those two transfers. Equal rows without an ID are separate payments.
- A row with a native ID is written with `import-id: "<kind>:<id>"` (`bank_id`
  becomes `bank:`, `fitid` becomes `ofx:`). A row without one is written with
  a content-hash import-id — `csv:sha256:<16 hex>` for CSV and `--config` rows,
  `ofx:sha256:<16 hex>` for `--ofx` rows — hashed from
  `date|amount|description|account` per the convention: the ISO date, the
  exact source amount with its commodity and trailing zeros stripped
  (`-54.2 USD`) — with the per-unit cost (and acquisition date and lot label,
  when the importer states them) or price of a source posting held at cost or
  priced (`10 AAPL {100 USD}`), so two same-day buys of one share count at
  different prices, and two same-day sales selecting differently dated lots
  (`{100 USD, 2024-01-02}` and `{100 USD, 2024-01-03}`) or by label or number
  alone (`{"X"}` and `{"Y"}`, `{100}` and `{120}`), are two rows; ids written
  before that (units only, or without the date or partial selector) still
  match, but only the same lot. A cost the importer leaves
  open (`-4 HOOL {}`) compares only what it states, so it matches the lot
  booking chose for the entry already in the ledger, or the lots it chose
  when the sale spans several (`-20 HOOL {}` against `-10 HOOL {150 USD}` and
  `-10 HOOL {155 USD}`, the units adding up) — the narration (or payee when
  narration is empty) uppercased with whitespace collapsed, and the source
  account. A row with both a payee and a narration hashes both, as
  `date|amount|payee|narration|account`, so rows that differ only in payee
  keep distinct ids however the export orders them. A payee or narration that
  itself contains `|` or `\` is written with each as `\|` or `\\` in the hash
  input, so payee `Shop|Branch` with narration `Purchase` and payee `Shop` with
  narration `Branch|Purchase` are different rows; ids written before that
  (unescaped) still match, but only when the payee and narration agree (see
  "Ids written before payees were hashed" below for an entry you reworded).
  Identical rows within one file take an occurrence suffix, so re-importing the
  same file skips every row.
  A row with one description is counted among the one-description rows only, so
  a blank payee cell beside rows that name a payee gives the same id wherever
  the row falls. Keep this metadata when editing
  entries. New writes no longer carry the pre-release `bea_import_id` key, but
  existing entries with it still match on re-import.
- A generated id matches by its digest under any source prefix
  (`<source>:sha256:<16 hex>`, where the source name is a lowercase letter
  followed by lowercase letters, digits, `-` or `_`, such as `lunch_money`). So a bank export
  overlapping history that `beancount-migrate` wrote as `monarch:sha256:…`
  (or `mint:`, `qbo:`, or the generic path's `ynab:`, `actual:` and the like)
  is skipped rather than written again. For each side of a merged transfer, the digest is found through
  `import-id` or `import-id-2`. The digest already binds the date, amount,
  description, and account of the original source row, so a canonical
  generated-id hit is a duplicate even if the ledger's date, amounts, payee, or
  narration were edited later. Preserve the ID while reviewing an entry; it
  records where that entry came from, not its current presentation. A canonical
  hit also takes precedence over older file IDs retained on the same entry.
- The time of day is the exception. A date cell that states one (any
  `--date-format`, typed or read from the file, with `%H`, `%I` or `%X`) is
  written on the entry as `time` metadata: 24-hour `HH:MM:SS`, plus the
  fraction and UTC offset when the cell gives them (`3/1/2026 9:15 PM` is
  `time: "21:15:00"`, `2026-03-01T09:15:00Z` is `time: "09:15:00+00:00"`, and
  a zone name is written as its offset: `… 10:23:45 EST` is
  `time: "10:23:45-05:00"`). The
  id still hashes the date alone, so two purchases at one merchant for one
  amount on one day share it across exports: a statement cut at noon puts the
  15:30 coffee in the next export under the id of the 09:15 one. Such a row is
  an exact duplicate only of an entry that states the same time (`09:15` is
  `09:15:00`; an offset counts only when both state one), under its id or
  under another occurrence of its digest input, where a file that listed both
  coffees put the second; or of an entry under its id that states no time,
  booked from a date-only export or before times were kept, so existing
  ledgers do not reopen. When every such entry states another time, the row is
  a possible duplicate naming that entry and both times, and `--apply` exits
  **4** until `--duplicates include` books it or `skip` leaves it out. An
  included row keeps its generated id, which the earlier entry also holds, so
  `bea update transaction` names either one by `file:line`. Re-importing
  either export then skips every row. Rows without a time match exactly as
  before, and keep their ids. Keep the `time` metadata when editing entries:
  `bea update transaction` and `bea update transactions` leave it in place.
- The account in the digest is the one the row was first imported to. An entry
  that is on `--account` only since then, moved there with
  `bea update transaction --account OLD=NEW` or renamed with its account, still
  finds its row, however you reworded or re-dated it. That row is a possible
  duplicate, and the reason names the entry's file and line and the account it
  was first imported to. `--duplicates skip` leaves it out. It is not skipped
  without asking, because another account can have had an equal row, such as one
  fee charged to two accounts on one day. bea looks under each asset and
  liability account the ledger opens, closed ones included, and each account it
  remembers from this ledger's imports. The old name of a renamed account is only
  among the remembered ones. So on another machine, or after you delete that
  record, such a row is found only while its entry has the bank's date, amount
  and text.
- An entry answers only for the account it was moved to. A row of the account it
  left is new there, equal or not. So is a row equal to a transfer from another
  account when it moves money the other way: the entry of checking's `-300.00 USD`
  puts 300.00 USD on savings, and savings' own `-300.00 USD` of that day is
  another transaction. If such an entry has savings' own id and lists savings
  first, the row is a possible duplicate: either you corrected its sign, or the
  entry was first imported to savings by mistake.
- A row that is on the account this one replaced is a possible duplicate as well.
  Its entry stays on that account, and the balance that moved counts it
  ([Rows of the account it replaced](#rows-of-the-account-it-replaced)).
- A bank can start to give its rows IDs: it adds an ID column to its CSV, or you
  change to its QFX. The next export then repeats rows of the last one with IDs
  the ledger has never seen. bea looks such a row up by its content hash too,
  under `--account` and the accounts named above. If an entry holds that hash,
  the row is a possible duplicate, however you reworded or re-dated the entry,
  and the reason names its file and line. The row is still written under its bank
  ID, never under the hash. It is not skipped without asking: when the export
  lists only one of two equal purchases of a day, nothing says which one it is.
  An entry that has an ID from this bank is another transaction, and one entry
  answers for one row. So a second row with the same date, text and amount and
  another ID is new.
- `--duplicates skip` leaves that row out and changes nothing on the old entry.
  The question comes back with each export that still reaches back to it. To
  settle it, add the row's ID below the entry's `import-id` in an editor
  (`bank_id: "T3"` for a CSV column, `fitid: "T3"` for a QFX). The row is then an
  exact duplicate.
- The hash finds a row only if the new export gives it the same date, amount and
  text as the old one did. A QFX often does not: bea joins its name, memo and
  type into one text. Such a row is compared with the entry as it stands, like
  any other row (see below), and is new when the texts differ, even if you never
  edited the entry. The same goes for a bank that drops its ID column, because
  the ledger has no hash of the rows imported with an ID. So compare the first
  import after such a change with the ledger before you apply it.
- Ids written before the amount was exact (it was rounded to two decimals with
  no commodity, or later to 28 significant digits), before the description
  was NFC-normalized, or since 0.3.1 with the description hashed after
  control-character escaping (a tab as literal `\x09` instead of collapsed
  whitespace) are still
  recognized: import offers every older spelling as a lookup-only key, matches
  it, and writes only the current one, so no re-hash pass is needed. An older
  *amount* digest also has to agree with the source amounts before it counts
  as a match, because that form was lossy enough to give two different rows one
  digest — a disagreement is ignored rather than reported as a conflict. A
  reused **native** bank ID with different source amounts or commodities is
  still a conflict.
- Ids written before payees were hashed, or before the bank's export had a
  payee column (narration only), also stay lookup-only. Because their
  occurrence suffixes followed the old export's row
  order, every such id that a group of same-narration rows reaches is given to
  the row with that entry's payee — an entry with no payee to a row with no
  payee; an id whose payee no row has (edited since) stays with the row at its
  old position. One-description ids that an earlier release numbered behind
  payee-bearing rows are matched the same way. If you re-dated such an entry
  since, its row is a possible duplicate whose reason names the entry's file and
  line, because the id does not say which of two merchants' equal rows the entry
  was. An entry whose amount you edited is not found by an older id.
- The same goes for an entry you reworded, if the row's text or the entry's has
  a `|` or a `\`, as card networks write `DINER\OAKLAND\CA`. An older id does
  not say where the payee ends in such a text, so with another payee or
  narration on the entry its row is a possible duplicate, never skipped. When
  the entry's payee and narration are the row's own text divided at another `|`,
  the entry is another transaction and the row is new. One exception: a row with
  a single description is a possible duplicate of an entry that has it divided
  into a payee and a narration, because you may have done that.
- Date, normalized payee, and signed source amount/currency identify a *possible*
  duplicate of a ledger entry even when bank IDs or narration differ, whatever
  price or cost the booked posting has if the row states none, because a bank
  can give a row a new ID. Two rows of one import are another matter: when each
  has an ID from the bank and the IDs differ, they are two transactions, and
  neither is a possible duplicate of the other, nor of the entry that the other
  one is by its ID. So the equal sales of a shop with one price, or two equal
  fares on a card, are all new (see "Equal rows with different IDs" below). An
  OFX row whose `DTUSER` purchase date differs from its `DTPOSTED` is also
  compared on the purchase date against the ledger's entries, and a ledger entry
  recording a `dtuser`
  purchase date is also compared on that date against every import's rows
  ([OFX without an importer](#ofx-without-an-importer---ofx)). A row with no payee (the
  one-description mapping) is compared by its normalized narration instead, so
  two different same-day purchases of one amount are both new. When either the
  row or an entry already in the ledger has no payee, the two meet on their
  narrations. So a bank export of rows a migration wrote as payee plus
  statement text is not booked again. A ledger entry with neither a payee nor
  a narration meets any row on its date and source amounts: it has no text to
  disagree with, so re-importing an export once booked with no text asks for
  a `--duplicates` choice instead of booking each row again. Text compares
  without one leading `'`, so an entry an earlier bea booked as
  `"'BRITISH GAS"` from a NatWest export meets the same row read as
  `BRITISH GAS` now. Two different named payees never meet on
  a shared narration, and neither do two rows of one export. Nor does a row meet
  an entry you re-dated onto its day, when another row of the same import is that
  entry by its ID: with a fare of 30 January that you dated 2 February, the fare
  that the bank lists on 2 February is new. This does not prove
  duplication: two real purchases can have identical details. `--apply` requires
  `--duplicates skip` or `--duplicates include`; choose include to preserve
  legitimate repeated purchases. Review the rows before choosing;
  the choice applies to all possible matches in that invocation.
  A ledger that loads `beancount.plugins.noduplicates` refuses a second
  identical transaction whatever you choose here. The refusal names the row or
  the ledger line it repeats; to keep both purchases, give one row another
  description in the export, or skip it and add it yourself with
  `bea add transaction` and another narration. Rows that their own IDs tell
  apart are no possible duplicates, so `skip` does not leave the second one out:
  give it another description.
- Equal rows with different IDs: one import is everything one `bea import` run
  reads, also when a Python importer reads several files. An ID counts when it
  comes from the `id=` column, an OFX `FITID`, or a `bank_id` or an `import-id`
  of the importer's own, and when no row of the import with another date or
  amount has it too. A generated `csv:sha256:` id, a blank cell, a branch number
  and a counter that starts again each day tell no rows apart, and equal rows
  with these stay possible duplicates. When some of the equal rows have no ID,
  each of those is one question, whatever the order: `T1`, `T2` and a blank cell
  are two transactions and one possible duplicate. An entry in the ledger that
  one of the rows is by its ID is that row, so no other row with an ID is asked
  about it. A download ends at the hour it is made. If the last one ended with
  `T1`, and the next one lists that day again with `T1` and `T2`, `T2` is new. A
  row equal to an entry whose ID no row of the import has is still a possible
  duplicate. So start each download with the day the last one ended in, or
  earlier. Before you choose `--duplicates skip`, look at equal rows that have no
  ID, and at those of a download that starts later in that day: `skip` leaves out
  every row that is asked about. Map `id=` to the bank's own reference, never to
  a line number or a number the download counts up. Those make every equal row
  another transaction, and the next download gives the same rows other numbers,
  or other rows the same ones. A charge that one file lists as pending and as
  posted, on one day with two IDs, is two rows as well: `status=Column` leaves
  the pending one out.
- The other side of a transfer is a possible duplicate too, whatever each bank
  calls it. A transfer written by importing another balance-sheet account (its
  first posting) that posts this row's amount to `--account` within three days
  is named as "A transfer from … already posts …; this row may be its other
  side". So `TRANSFER TO SAVINGS` imported from checking and `TRANSFER FROM
  CHECKING` from savings are booked once, after `--duplicates skip`. A transfer
  has one other side, so it is offered to one row of this import: first a row
  that posts to the account the transfer came from, then the row dated nearest
  it, then the earlier row. So a transfer from savings goes to `TRANSFER TO
  SAVINGS`, not to a brokerage transfer or a deposit of the same amount beside
  it, which is new and which `--duplicates skip` keeps. When no row posts back,
  because no rule matched it for instance, the nearest one is still offered the
  transfer. A row whose own ID is already in the ledger is that entry, not a
  transfer's other side, so an export that overlaps the last one still offers
  the transfer to the row that may be it. A row that may be another ledger
  entry, such as a deposit entered by hand, is offered the transfer only when
  no other row fits.
- A row that an opening balance of the source account already counts is a
  possible duplicate too, and the reason names the opening entry with its file
  and line. A ledger made with `PRINT FROM OPEN ON 2027-01-01` holds 2026 as one
  sum for each account, without the IDs of the entries in it, so nothing else
  says that a January download's last December rows are booked. The
  [new-year recipe](USAGE.md#start-a-new-year-in-its-own-file) says which rows
  each kind of opening counts. `--duplicates skip` leaves them out, and
  `include` adds them to that balance, which is right for a row it missed. The
  choice covers every possible duplicate of the run: to write one of several,
  skip them all and record it with `bea add transaction`. An opening you typed
  stops counting once the account has an older entry. So for a row it missed, or
  to import the history before it, move that opening to before the rows instead,
  with the balance the account had then. Only the source account's opening holds
  a row back. A transfer that the other account's opening may count is new, and
  changes that account's balance. If that opening is an `S` entry and the row is
  dated no later than three days after it, a note names the row: look for the
  transfer in the old ledger, and
  [leave the row out](USAGE.md#start-a-new-year-in-its-own-file) if it is there.
- Identical nontransaction directives are skipped. They are compared, and
  written, as the ledger reads them back: text in Unicode NFC, and a balance
  assertion without the difference a failing one reports. A `price` directive
  follows `bea add price` instead: the ledger keeps one quote per commodity and
  day, so a price equal in value to a recorded one (`110.0` against `110.00`)
  is a duplicate, and a different amount for that day — recorded in the
  ledger or in an earlier row of the import — is a conflict naming both
  values, which `--apply` refuses with exit **4**. A same-day quote in the
  other direction that disagrees is a conflict too. A price a plugin such as
  `implicit_prices` generates counts as neither. Import does not change the
  meaning of existing transactions or delete them, and never modifies existing
  lines: appended entries are written where `bea format` would put them, and
  `bea format` remains the only command that realigns a file.
  Amount corrections and recategorization of existing entries remain deliberate
  ledger edits.

Both existing entries and accepted rows in the same batch participate in
matching. Existing entries are the ones written in the ledger's files, compared
as their lines write them. A purchase you typed is still a possible duplicate
when a plugin renames its payee, changes its amount or date, copies it or drops
it, and `Existing entry at` shows it as you typed it. What only a plugin tells of
is neither a duplicate nor a possible duplicate: a `fava.plugins.forecast`
projection, an amortization copy, a renamed payee, a generated fee on a written
transaction's line.

A forecast's template is a plan, not a payment, so a real payment it predicted
imports as new, on the template's own date too. With a forecast plugin of your
own, an entry is a plan when the plugin takes a marker such as `[MONTHLY]` off
its narration, drops it and it is flagged `#`, or posts its whole amount on two
or more dates from its file and line. It is a payment if the entry on its own
date keeps the payee and narration you typed.

A stable ID counts whatever a plugin does to the payee or narration: the entry
keeps its `import-id` and bank ID, so the same export imported again is still
skipped.
`bea add transactions --from FILE.json` remains a plain validated
append operation and intentionally does not deduplicate.

### Shares and rates in duplicate decisions

A row from a Python importer can state what its shares cost, or at what rate money was
exchanged. bea compares what that comes to for all the units of a posting, not the
number for one unit. Two costs are the same if they differ by no more than a cent for
each lot (1 JPY, 0.001 KWD, or the eighth decimal of a coin). So a row that sells 7
shares at 711.67 USD is the entry that took them from a lot at 101.666… USD a share. It
does not matter whether the importer gives the cost for each share or as a total, as a
`Decimal` or a `float`, or with the lot's day or without it.

| The row, and an entry with its date, text and units | Both have the ID that the bank or the importer gave | Otherwise |
| --- | --- | --- |
| The cost is the same | duplicate | possible duplicate, or duplicate if the content hash is the same |
| The cost differs by what a printed price or rate leaves out (`0.9194 EUR`), or the entry leaves it open (`{}`), and the same money is paid | conflict | possible duplicate |
| The cost differs by more, such as a fee, or both name the lot's day and the days differ | conflict | new |

A possible duplicate is a question, because two purchases of one day can cost nearly the
same. The reason gives both costs. An entry counts as nearly the same for one row only:
for the nearest one, if no row agrees with it as written.

bea 0.6.0 and earlier did not read a cost that an importer gives as an `int`, a `float` or
text, and wrote `{USD}`. Under the same ID such an entry is a duplicate of its row,
whatever its shares cost.

After a change in the importer, the rows of an old file have other hashes. An entry whose
date, payee or narration you have edited may then not be found, and its row is new. Look
through the preview of an old file for such rows, and leave them out.

`--duplicates` does not settle a conflict. If the cost in the file is the right one, write
it into the entry. If the entry is right, leave the row out of the file.

## Python dependencies and metadata

No extra dependency is needed for the CSV mapper or the importer interface
itself. The no-code OFX import and configurations that `import beangulp` (or
other importer packages) need Beangulp in the **managed engine**, not the bea
frontend:

```bash norun
# Needs network to provision Beangulp into the managed engine, a Python importer,
# and a real OFX/QIF (or similar) bank export.
bea engine enable beangulp
# The system libmagic library is optional: only importers that call
# python-magic themselves need it.
bea --file books/main.bean import bank.ofx --account Assets:Checking
bea --file books/main.bean import bank.ofx --config importers.py
# Standalone Beangulp lifecycle (not bea import --apply):
bea ingest identify --config ingest.py downloads/
bea ingest extract --config ingest.py downloads/ -o extracted.bean
bea ingest archive --config ingest.py downloads/ -o documents/ --dry-run
```

A file written for Beancount 2 imports `beancount.ingest`, `beancount.query` or
`beancount.prices`, which Beancount 3 dropped. No package can be installed to
add them, and the refusal names what replaced each. For `beancount.ingest`,
read a CSV with `--csv` and an OFX file with `--ofx`, or port the file: enable
Beangulp, import from `beangulp` instead of `beancount.ingest`, and list each
importer in `CONFIG` as `beangulp.Adapter(Bank(...))`. Beancount 2's configured
CSV importer (`beancount.ingest.importers.csv`) returns only the bank's side of
each row unless it has a `categorizer`, and `bea import` shows such a row as
`invalid`, so use `--csv` for those files. An installed importer package that
does this needs a release made for Beancount 3.

Beangulp 0.2.0, the version the managed engine pins, accepts
`bea ingest extract --reverse` (`-r`) and exits 0 but ignores it: entries are
still serialized oldest first. `bea` forwards the flag unchanged, so this is
upstream behavior, not a dropped argument. For newest-first output, set it in
the importer instead, independent of the flag:

```python norun
def sort(self, entries, reverse=False):
    entries.sort(key=lambda entry: entry.date, reverse=True)
```

With that override, a statement listing September 3, 1, 2 extracts as
September 3, 2, 1. The rows of one date stay as the importer returns them, which
has to be [in the order of trading](#a-python-importer---config): Beancount books
them from top to bottom, and a purchase has to stand above its sale. Revisit this
note when the pinned Beangulp changes.

`bea engine status` shows whether each optional feature is enabled. This does
not alter the Homebrew/PyPI frontend environment. Add third-party importer
packages the same way you would for any engine-side dependency once Beangulp is
enabled, or keep a separate project environment for custom importer development.
For raw identify/extract/archive that preserve Beangulp hooks, dry-runs, and
archive naming, use `bea ingest` with an ingest script that calls
`beangulp.Ingest(...)()`. Preview/apply into the ledger remains `bea import`.

Native transaction and posting metadata are retained, including booleans,
decimal numbers, dates, and amounts. A Python `int` metadata value is written
as a number (`check_number=1042` becomes `check_number: 1042`); a value
Beancount cannot print, such as a `float` or an arbitrary object, stops the
import with `Importer NAME row N cannot be written as a ledger entry` and
writes nothing. So does a row that prints but would not read back as one
directive (an uppercase metadata key, a `NaN` amount, a tag with a space), a
date that is not a `datetime.date`, and a source posting with no amount; the
sentence goes on to name the field. A row the ledger refuses once appended,
such as one that does not balance, is shown `invalid` with Beancount's reason,
is not counted ready, and `--apply` refuses with exit **1** naming it. A row
that fails only because of it, such as the sale of a lot that it buys, is
`invalid` too, and its reason names the row to correct. Custom directive boolean/date values also
survive listing and serialization. See [the JSON reference](USAGE.md#investment-postings-and-metadata)
for the typed metadata representation used by `bea list transaction` and
`bea add transactions`.

Imported payees, narrations, and string metadata replace CR/LF line breaks with
spaces before preview, duplicate matching, and writing. A quoted multiline CSV
field therefore stays on one ledger line, keeping merchant-provided text
readable in diffs and tables. Quotes and backslashes retain their contents;
typed metadata retains its type.

In global `--json` mode, preview and successful application return the normal
envelope. An application blocked by conflicts or validation exits **4** or
**1** and includes the full preview in `error.result`, with `written: 0` and
the same `notes`, `date_format` and `remembered` fields a preview carries. A
failure with no preview, on a run whose column mapping was remembered or read
from the header row, lists those settings notes first in the error details.
This includes refusals while checking remembered date formats or decoding
the next export. If reading the header fails before a mapping can be found,
the details still include any warning about unreadable remembered settings.
The same details appear in human output. Fully typed column mappings keep
the error’s own details.
When a remembered Python importer does not recognize the file, `error.result`
holds its path in `config`, `config_source` `remembered` and `recognized`
`false`, and `error.hint` names the flags that read the file without it, if bea
can.
Review refusals also list the affected preview row numbers and reasons in
the error details, including in human `--apply` output.
