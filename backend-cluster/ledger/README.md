# beancount-ledger-v2

Standalone TypeScript service that parses, validates, and queries Beancount
ledgers, built on the [`@rustledger/wasm`](https://www.npmjs.com/package/@rustledger/wasm)
engine (a Rust reimplementation of Beancount, 10-30x faster than the Python
parser).

## Why a separate service

`@rustledger/wasm` is GPL-3.0-only. Running it in-process inside another
service would make that service's Docker image a conveyance of GPL-licensed
code. Instead, the engine is contained in this standalone sidecar, which
other services talk to over plain HTTP/JSON. See `NOTICE` and
`src/foundation/rustledger/README.md` for the containment rationale and
`AGENTS.md` for the hard rules.

## Architecture

- `src/foundation/rustledger/` - the Beancount engine (WASM loader, parsers,
  report builders, plugins)
- `src/foundation/clients/` - Gitea file-map loading + caching
- `src/features/gitea/` - generated Gitea API client + auth
- `src/features/ledger/` - request-to-engine orchestration (reports, journal,
  entries, shell/BQL queries)
- `src/api/` - Koa route handlers, one file per endpoint family
- `src/server/` - auth, error handling, server bootstrap
- `src/shared/` - errors, logging, caching, locking, path-safety helpers

There is no database and no user table: auth is Basic/token credentials
forwarded verbatim to Gitea, which is the sole source of truth for identity
and repository access.

Internal JSON requests have a bounded body allowance of about **7.4 MiB**
(`JSON_BODY_LIMIT_BYTES` in `src/server/start-server.ts`). It covers the
largest body backend-v2 sends: a projected check of at most 5,000,000 decoded
bytes (`MAX_PROJECTED_BYTES`), as base64 inside JSON, with 1 MiB for the
envelope. The old 2 MiB allowance refused batches the gateway's own 2 MiB
request cap admits once their files were re-encoded (w23-routine/074). It is a
transport limit, separate from the gateway's decoded-file policy. It does not
impose a decoded upload cap on generated or merged ledger contents. A body past
it, JSON or form, is refused with **413**, which backend-v2 reports as
`BAD_USER_INPUT` "split it into smaller batches", not as an outage.
URL-encoded forms retain the parser's default **56 KiB** limit, and multipart
routes keep their existing route-specific handling.

## Where an answer differs from stock Beancount

The service serves what `@rustledger/wasm` reads, books and answers. It does
not rewrite a ledger or a query to match stock Beancount or beanquery to the
letter. What it adds to the engine is in the sections below, and
`scripts/kept-behaviour.ts` checks most of it on the live engine
(`yarn verify:rustledger`). The differences users meet:

- An error has the engine's words, code and hint, not `bean-check`'s
  ([validation](#validation-what-the-service-adds-to-the-engines-errors)). A
  managed price source that is down still says so.
- BQL `value()`, `convert()`, `getprice()` and `AT value` take a purchase or
  sale newer than the last `price` entry as a price
  ([below](#bql-market-values-and-a-newer-trade)). Reports do not.
- Entries of one day in two files are booked, and listed by BQL, in include
  order, not by line number
  ([below](#booking-same-day-entries-in-two-files)).
- Some amounts left out round differently
  ([below](#booking-an-elided-postings-rounding)).
- A sale from an `AVERAGE` account is booked at the average cost of what the
  account holds, where stock refuses it (`AVERAGE method is not supported`).
- A transaction the engine cannot book is refused whole. Stock leaves out the
  currency group that failed and books the others, so a fee in another
  currency on a refused sale moves its account there and not here.
- Plugins declared in an included file run, where stock runs the entry point's.
- BQL answers some queries stock refuses, refuses some it answers, and reads
  some otherwise ([below](#bql-answers-that-differ-from-stock)).

## Report coverage

Income-statement and overview flow series, account-report interval totals,
and `/interval-totals` cover the full selected period. They no longer keep only
the latest 100 intervals: a full non-leap year with `interval=daily` returns
365 rows. Consumers should aggregate or window charts explicitly if needed;
the report service does not apply a chart display limit to financial data.

A series holds at most **3,660 intervals** (`MAX_REPORT_INTERVALS` in
`interval-series.ts`): ten years of days, which any ten calendar years fit,
70 years of weeks, or three centuries of months. The overview, both
statements, `/interval-totals` and `/account-report` refuse a longer span
with `BAD_USER_INPUT` before they build a row, naming the interval, the span,
how many intervals it makes (Fava 1.31's count) and the limit, and asking for
a coarser `interval` or a shorter `time`. Without `time`, the span is the
ledger's own, from its first transaction to its last transaction or price. A
report never cuts a series short: before the limit, a 100,000-step loop guard
let the last row of `interval=day` over `1000-01-01 - 9000-01-01` cover every
remaining year (w31-routine/392).

Each interval costs this service's request thread (every held lot valued at
each interval's end) and backend-v2 (every row resolved). In production,
`interval=day` over 1980-2020 (14,611 days) held the API for 12 s and a
concurrent request got 502. In process, the overview of the 2,053-entry
example ledger at the limit takes 0.2 s here, and of a ten-year
`bean-example` ledger with 3,794 transactions 0.75 s, most of it the lots it
values each day (2,000 days still take 0.58 s). Fava has no such limit.

## Report trees: `cost` under `at_value`

Read `at_value`, every node of the balance sheet, income statement, trial
balance and overview trees also carries `cost` and `cost_children`: its own
and its subtree's lots at their booked cost, as Fava 1.31's
`serialise_with_context` adds them (`with_cost=g.conv == AT_VALUE`). A broker
account holding `10 VTI {100 USD}` quoted at 130 reads `balance {"USD":
"1300"}` beside `cost {"USD": "1000"}`, so the gain is their difference. Cash
reads its units in both; an empty map is `{}`, as Fava sends it. An income or
expenses tree, valued by day (w1/m49), still reads its lots' booked cost.
Under `at_cost`, `units`, `units_by_cost` or a currency no node carries either
field, and neither does `/hierarchy`, Fava's hierarchy chart (w31-routine/482).

## BQL column types

BQL refusals for an unclosed string or a typographic quote identify its Unicode
code point and zero-based UTF-8 byte offset. The service uses straight quotes
as string delimiters and accepts typographic punctuation inside them. REST,
GraphQL, and MCP receive the service's diagnostic.

BQL query tables include column names and `dtype` labels. The pinned
`@rustledger/wasm` 0.25.0 result does not expose an expression schema, so the
ledger service infers these labels from non-null returned cells and canonical
column names. Numeric-looking or date-looking string literals can be labelled
`Decimal` or `date`, and a projection alias can change a label. Empty or
entirely null columns fall back to their output names.

A double-quoted name is the column when it names one, as written, and a
string otherwise, as stock reads it: `"number"` is the `Decimal` column and
`"NUMBER"` and `"hello"` are strings. The labels follow (`quotedColumn` in
`bql-expression-typer.ts`, w6/m14). The label does not see the table: `"number"`
on `#prices`, which has no such column, is a string there; it reads `number`, so
it is still labelled `str`, but over no rows `Decimal`.

The service writes such a name bare before the engine sees it
(`unquoteBqlColumns` in `bql-column-quotes.ts`, w6/025), so a quoted column
meets every guard and rewrite the bare one does: `GROUP BY "account"` groups
`account`. It goes by the rows each SELECT reads: a table's columns, or a
subquery's outputs. Three quoted names keep their quotes:

- In `JOURNAL "account"` it is the account pattern. Stock reads the column there
  and lists every posting.
- An unaliased item of a subquery is named with its quotes, as in stock: over
  `(SELECT "account")`, `account` is not found and `"account"` is the text. Give
  it an alias. An outer `SELECT *` reads the column, and names it without quotes.
- A key that is also another item's alias still sorts by the alias in the
  engine, where stock sorts by the column: `ORDER BY "date"` after
  `account AS date`.

An unaliased expression keeps the text it was written with as its column name,
as stock beanquery does: `SELECT 1+1` answers a column named `1+1`,
`UPPER( payee )` is `UPPER( payee )`, `TRUE` stays `TRUE` and `null` stays
`null`, where the engine alone would print `1 + 1`, `UPPER(payee)`, `true` and
`NULL`. An alias names its column, and a bare column keeps its canonical name
(`Year` answers `year`). A wildcard, a `PIVOT BY` (its columns are a row key
and one per pivot value, such as `account/month(date)`, `7`, `8`), or a SELECT
list the service cannot line up with the engine's columns one for one, keeps
the engine's own names.

For example, `'00123' AS reference` can be labelled `Decimal` while
`'00123' AS account` is labelled `str`; both preserve the string `"00123"`.
Numeric `1.25 AS account` can conversely be labelled `str`. Consumers should
not coerce an identifier to a number solely from this inferred label. Scalar
text and decimal strings retain their values and precision.

NULL cells stay `null` in the shell result (`toShellCell` in
`src/features/ledger/service/ledger-shell-mappers.ts`), so a missing payee or
price, `SELECT NULL`, or a `sum` over an empty filter reads `null`, while an
empty string stays `""`. REST JSON and MCP `runBqlQueryStructured` return the
`null`; GraphQL `queryShell` keeps its pre-migration `""` for a NULL cell
(backend-v2's resolver converts it) so the generated dashboard and mobile
clients are unchanged (w23-routine/075 option b1). The text table prints a NULL as a
blank. Use `IS NULL` in the query to tell a missing value from an empty string
on GraphQL (`WHERE payee IS NULL`).

Set-typed cells (tags, links, `other_accounts`, …) render identically in text
and structured results: members sorted and double-space-joined, the way stock
beanquery prints a set. An empty set reads `""`. The dtype still says `set`
while the value is a string; returning real JSON arrays is a three-surface
contract change, still undecided (w23-routine/119).

Amount and Inventory cells are both `{currency: number}` maps in the structured
result, and they differ on zero (w5/1247). An Amount is one stated quantity, so
its zero is a value: a `balance … 0 IRAUSD` assertion's `amount` reads
`{"IRAUSD": "0"}` and `units(position)` of a `0.00 IRAUSD` posting reads
`{"IRAUSD": "0.00"}`, as written, which is what the text table and stock print.
An Inventory drops a currency that nets to zero, as Fava's `simple_units` does,
so a zero-net `sum(units(position))` or an empty running `balance` reads `{}`
(w23-routine/022, w23-routine/200). The engine's cell cannot tell the two
apart, because it answers some stock Inventories with one Amount
(`convert(sum(position), 'USD')`, `cost(sum(position))`). So the column's
SELECT item decides, typed by stock's signatures
(`amountKindOfSelectExpression` in `bql-expression-typer.ts`): an Amount
column (`amount`, `discrepancy`, `price`, `weight`, `units()`, `cost()`,
`value()` or `convert()` of a position or an amount, `neg()` of an amount,
`only()`, and `first`, `last`, `min` or `max` of one) keeps its zero, bare or
aliased. Every other column, and an item the typer cannot read (a subquery's
column, for one), drops it.

REST, GraphQL and MCP share this query producer and its limitations. Reliable
expression types independent of aliases, including empty or entirely null
columns, require a supported engine schema. The service does not reconstruct
that schema by parsing user queries or coercing values.

## BQL inventory text

As text (`queryShellText`: MCP `runBqlQuery`, REST `query` with
`Accept: text/plain`, GraphQL `queryShellText`), an inventory cell reads as the
structured cell does: the units held, summed per currency, currencies A to Z
(`formatInventoryText` in `ledger-shell-mappers.ts`). That covers
`sum(position)`, the running `balance`, `BALANCES` and `JOURNAL`'s balance. An
account that holds GLD in four lots reads `17 GLD` (w31-routine/434). A lot a
sale emptied and a currency that nets to zero are left out, and an inventory
that holds nothing is blank (w31-routine/160, w23-routine/200).

Stock beanquery 0.2.0 merges the positions of a currency held without a cost
(`7.5 USD` and `2.50 USD` read `10.00 USD`), as the engine does. It lists each
lot held at a cost with that cost:
`8 GLD {304.17 USD}  5 GLD {231.38 USD}  2 GLD {278.99 USD}  2 GLD {205.78 USD}`.
The sum here is what stock prints for `units(sum(position))`, and what Fava's
query page and the structured result read. Two differences from stock's text
stay. The text shows no lot cost, and it joins currencies with
`, `, where stock lines each one up in its own padded sub-column. For each
lot's cost, select `position` per posting, which prints the lot with its
cost and date (`8 GLD {304.17 USD, 2020-01-08}`).

The engine's inventory cell carries each lot's cost since 0.25
(w31-routine/404), so the text could print each lot with it, as stock does and
as the single `position` cell does (w23-routine/015). It does not yet.

## BQL text table layout

As text, a column is as wide as the wider of its header and its values, so a
header is never cut to its values as stock's is (w23-routine/138), and widths
count code points (w31-routine/657). A header is centered as Python's
`str.center` centers it, as stock does: an odd space goes on the left when the
width is odd too, so `number` over seven columns reads ` number`. An Amount,
Position or Inventory column is laid out as stock lays it out (`amountColumnText`
in `ledger-shell-mappers.ts`, w31-routine/658): every number on the decimal
point, in a field that keeps a column for the sign, then its currency, padded
to the column's widest. The amounts keep to the right under a header wider
than they are, as a number column's do. A single-currency `sum(position)`, a
running `balance` and a `position` without a cost print stock's bytes.

Three differences stay. Stock rounds every amount to the ledger's display
precision, the number of decimals most often written for its currency; the
text keeps the engine's digits and pads a shorter fraction with spaces, as
both do in a Decimal column, so an interpolated `5002.500 USD` beside
`1200.00 USD` reads ` 5002.500 USD` and ` 1200.00  USD`, where stock prints
` 5002.50 USD`. A lot prints its date and label with its cost
(w23-routine/015). An inventory column with two currencies in one cell keeps
its `, `-joined text unaligned (see "BQL inventory text").

## BQL integer arithmetic is `Decimal`

Stock beanquery types integer `sum(...)` and integer `+`, `-`, `*` as `int`
with JSON-number cells. The pinned engine does that arithmetic in exact
decimals, because a JS number loses integers above 2^53 (`SELECT
9007199254740993` is exact), and answers a string cell. The dtype follows the
cells: `sum(year)`, `year + 1` and `1 + 1` report `Decimal` (`"44564"`,
`"2026"`, `"2"`), the same with rows and with none, where it used to flip from
`int` to `Decimal` as soon as a row appeared. `%`, `count`, `min`, `max`,
`round`, `abs` and bare integer columns keep `int` and a number. Giving
integer arithmetic `int` cells would change the JSON type of cells on REST,
GraphQL and MCP and needs a rule for results past 2^53, so it is not done
(w23-routine/215, option b).

## BQL integer arguments to `substr()`, `round()` and `root()`

The engine's `substr()` positions, `round()` places and `root()` count take an
integer only, and the integer arithmetic above is a `Decimal`. So
`substr(narration, 0, length(narration) - 3)`, `round(number, 3 - 1)` and
`root(account, year(date) - 2014)` are refused where stock answers. The refusal
says to wrap the argument in `int(…)`, which answers (`ENGINE_GAPS` in
`ledger-shell-service.ts`, w31-routine/641). `root(account, -1)`, which drops
the last component in stock, is refused too, naming `parent()`: nest one for
each component to drop.

## BQL string concatenation

Stock beanquery concatenates strings with `+` (`'a' + 'b'` → `ab`). The pinned
engine adds numbers only and refuses it (`arithmetic requires numeric values`).
BQL here has no other spelling: `||` is a syntax error, `concat()` is unknown,
and `joinstr` only joins the members of one set. Concatenate outside the query.
Engine support is tracked upstream (w23-routine/blocked/022).

## BQL `open` and `close` of the accounts table

`SELECT * FROM accounts` serves each account's open and close dates, as it
did on 0.24 (w23-routine/195). 0.25 reads the columns as the Open and Close
directives, so a cell held the directive and `WHERE open >= 2024-01-01` or
`year(open)` failed. Stock beanquery 0.2.0 has no accounts table to follow.
The query path reads each bare `open` and `close` in a SELECT over `accounts`
as its `.date`, in a subquery too (`account-dates.ts`, w6/m14); `yarn verify:rustledger` fails
its "raw engine reads the accounts table's open as the Open directive" check
once the engine reads a date again.

## BQL `str()` and date arithmetic

0.24's `str()` refused positions, inventories and sets, and its `+` and `-`
refused every date pair (w23-routine/155, w23-routine/165). Since 0.25 the engine
reads `str(position)` and `str(balance)` as stock (`3000.00 USD`,
`(3000.00 USD)`), shifts a date by days and counts the days between two, and
the date-arithmetic refusal is gone (w6/m14). A metadata date counts too, so
`entry_meta('due') - date` reads an invoice's terms in days, and NULL without a
`due` (w6/017); where a `due` is text (`"net 30"`), the engine fails the query
with `arithmetic requires numeric values` and stock reads NULL for that row.
`str()` of a set reads its members (`trip, work`), where stock prints Python's
`frozenset({'meals'})`. A quoted column (`SELECT "narration"`) also reads the
column since 0.25, as in stock, and its refusal (w23-routine/157) is gone.

## BQL `FROM OPEN ON` and `FROM … CLEAR`

Stock's `FROM OPEN ON <date>` leads with a synthetic opening-balances entry
dated the day before (opening legs per balance account offset to
`Equity:Opening-Balances`, plus an `Equity:Earnings:Previous` leg), and
`CLEAR` books every Income and Expenses balance into
`Equity:Earnings:Current`, reading the roots and the earnings account from the
entry point's options. 0.24 filtered a plain date suffix for `OPEN ON`
(w23-routine/166) and ignored `CLEAR`, which the shell refused (w1/192,
w31-routine/441). Since 0.25 the engine does both as stock does, renamed roots
included, and the refusal is gone (w6/m14). So do `BALANCES … AT value` and
`JOURNAL … AT value`, which 0.24 answered in units (refused, w23-routine/020),
and a `BALANCES FROM` window that sells a lot bought before it, which 0.24
failed with `No matching lot`. `JOURNAL`, whose window dates 0.24 ignored,
opens and closes as `SELECT` does, and `CLOSE ON` books the conversions entry
that nets the balances at cost to zero in each currency (w6/022).

## BQL market values and a newer trade

Stock values a lot (`BALANCES … AT value`, `JOURNAL … AT value`, `value()`,
`convert()`, `getprice()`) by the `price` directives alone. The engine also
takes a price from each posting's cost and `@`, so ten shares quoted at 200 USD
and bought later at 150 are worth 1500 USD here and 2000 in stock. On one day a
`price` directive wins over a trade. `#prices` does not list a trade's price.

A lot of a commodity no `price` directive quotes stays in units in stock, and is
valued at its trade here. To read the last quote, look the price up at
its date (`getprice('HOOL', 'USD', 2026-08-01)`), or read a report: reports
value from the ledger's own price map and are not affected. Fixed upstream in
rustledger#3396, not yet released (w6/051, w1/229).

## BQL `PRINT`

`PRINT` lists one row per directive: a transaction with its costs, prices,
metadata, posting flags and booked lots, and every field of the others. `PRINT
FROM …` applies the filter to every entry, not only transactions (w5/1201), and
the `OPEN ON`, `CLOSE ON` and `CLEAR` windows (w6/016, w6/m14). Like `SELECT`,
it also answers a filter written after the window and an unpadded window date
(`CLOSE ON 2027-1-1`), which stock refuses as syntax errors.

As text (`queryShellText`: MCP `runBqlQuery`, REST `query` with
`Accept: text/plain`, GraphQL `queryShellText`), it is Beancount in the layout
stock's shell writes (`printer.print_entries`): a blank line before every
transaction and commodity and wherever the directive type changes, and no
header, rule or padding (`stockPrintText` in `stock-print.ts`,
w31-routine/418). `rowCount` is the number of directives.

Where it differs from stock:

- The spaces that align a column: the engine writes
  `2026-01-01 open Assets:Cash USD` where stock pads the currency to column 60.
- A document's path is the ledger's own relative path, not an absolute one.
- A note or event string is escaped, where stock writes it as it stands and its
  own output fails to reload. A `custom` value's `\"` is escaped twice, so it
  reads back with its backslashes.
- An elided leg keeps the engine's interpolation (see
  [Booking: an elided posting's rounding](#booking-an-elided-postings-rounding)).

The text of a ledger with a `pad` holds the `pad` and its `P` transaction, as
stock's does, so reloading it reports `Unused Pad entry`. On a ledger BQL reads
[written out](#bql-on-a-ledger-with-a-pad), it holds the `P` transaction alone.

A transaction the ledger could not book is printed by its header line, with
its tags, links and metadata and without its postings, as stock's booking
leaves it, and `#entries` counts it, so a payee's transactions number the same
as in the journal, which marks it not booked (`stockKeptEntries` in
`queryStreamOf`, w23-routine/540). No posting of it is in any sum. One with two
elided amounts is left out, as stock drops it.
Two counts can still differ from stock's. A transaction refused for an amount
written without its currency is listed too; stock books it in the one currency
the amount's account holds, and drops it where that is none or several. And an
elided amount beside one with only a currency (`Assets:Cash  USD`) is left out,
since the engine reports the two as elided amounts.
`scripts/kept-behaviour.ts` pins stock's counts.

## BQL `cost` column has no sign

Stock beanquery has no `cost` column. The pinned engine has one, and on a sale
or a short opening it reads the lot's cost without its minus sign:
`-2 VTI {100.00 USD}` reads `200.00 USD`, where `cost(position)` and `weight`
read `-200.00 USD`. So `sum(cost)` adds every sale to the cost basis. Use
`cost(position)`, or `number * cost_number` for the signed cost number
(w31-routine/163). `cost(position)` reads a posting held without cost as its
units, where the column reads NULL: add `WHERE cost_number IS NOT NULL` to keep
only the postings held at cost.

## BQL `cost()` and `value()` of an inventory

Since 0.25 the engine costs and values an inventory per currency, as stock
beanquery does: `cost(balance)` of `400.00 EUR, 670.00 USD` reads both
amounts, and `value(sum(position))` of that cash beside `2 QAVTI {150.00 USD}`
priced at `200.00 USD` reads `(1070.00 USD, 400.00 EUR)`. 0.24 added every
currency up under one name, so the shell refused those queries; the refusals
went with the bump (w6/m14).

## BQL `balances.discrepancy`

The pinned engine leaves `balances.discrepancy` NULL even for a failing
assertion, where stock reports the difference. The shell fills it from the
validator (the figure the journal already serves, `actual - expected`): when a
query selects `discrepancy` (or `*`) from `balances` as a plain column, the
`date`, `account` and `amount` of each row are added to the query as hidden
columns, the failing assertions' differences are looked up by them, and the
hidden columns are dropped again. A passing assertion stays NULL. The query is
otherwise run as written, so `WHERE` on other columns, `ORDER BY` and `LIMIT`
behave as usual.

Where the engine would evaluate `discrepancy` over NULL and answer silently
wrong — in `WHERE`, `ORDER BY`, `GROUP BY`, a function or aggregate, a
computed column, a `DISTINCT`/grouped query, or a subquery over `balances` —
the query is refused with the supported form (`SELECT date, account, amount,
discrepancy FROM balances`). Reported upstream as rustledger/rustledger#2823;
drop the enrichment when the engine fills the column (w23-routine/m19,
w31-routine/494).

## BQL `getprice()` and `convert()` chain through a third currency

Stock beanquery reads a price only from the pair itself or its inverse:
`getprice(base, quote[, date])` answers NULL, and `convert(<amount>,
currency[, date])` leaves the amount in its own currency, when the ledger has
neither by that date. Only `convert(<position>, …)` of a lot at cost goes
further, through that lot's cost currency. The pinned engine falls back to one
hop through any other currency for every `getprice` and `convert`, a deliberate
rustledger extension (rustledger/rustledger#2152). On a ledger that holds
11 VTI at cost in USD and records only `price VTI 125.00 USD` and
`price EUR 1.20 USD`:

| Query                                                                         | REST, GraphQL and MCP                      | `bean-query`, `bea query` |
| ----------------------------------------------------------------------------- | ------------------------------------------ | ------------------------- |
| `SELECT getprice('VTI', 'EUR'), getprice('EUR', 'VTI') LIMIT 1`               | `104.1666666666666666666666667`, `0.00960` | NULL, NULL                |
| `SELECT convert(units(sum(position)), 'EUR') WHERE account ~ 'Broker'`        | `1145.833333333333333333333333 EUR`        | `11 VTI`                  |
| `SELECT convert(units(position), 'EUR', 2026-08-25) WHERE account ~ 'Broker'` | `1041.666… EUR`, `104.166… EUR`            | `10 VTI`, `1 VTI`         |

Both agree on a recorded pair or its inverse (`getprice('USD', 'EUR')` is
`0.8333333333333333333333333333`), on `getprice('EUR', 'EUR')` (`1`), on a
currency with no route at all (`getprice('GBP', 'EUR')` is NULL), and on
`convert(position, 'EUR')` for a lot whose cost currency is the only route
(`1041.666… EUR`). When several routes exist, the engine takes the one whose
older leg is newest rather than the lot's cost currency, so a lot can convert
through another currency than stock uses. The engine's lookups also read a
rate from a posting's `@` price, which stock does only with the
`implicit_prices` plugin (w1/229). To match stock, convert only to a currency
a `price` directive quotes against the source currency, either way round;
`SELECT * FROM #prices` lists them on both.

The engine has no option to turn the chain off, and the service cannot undo it
afterwards: a chained figure looks like a direct one, and the lookup can sit
anywhere in an expression. The hosted reports are unaffected, since they value
from the ledger's own price map. `yarn verify:rustledger` fails its "hosted
getprice and convert still chain" check once an engine bump stops chaining;
then this section goes (w31-routine/143).

## BQL minus of a NULL

Stock beanquery reads `-x` as NULL on a row where `x` is NULL. Without a cost
or a price, `cost_number`, `number(price)` and the numbers computed from them
read NULL. The engine refuses the whole query at the first such row
(`type error: negation requires numeric value`, in `HAVING` `Cannot negate
non-numeric value`), and does the same for a minus of an amount, a position or
an inventory, which stock refuses too. Its `neg()` answers all of these, NULL
as NULL, so the refusal names it (`ENGINE_GAPS` in `ledger-shell-service.ts`,
w31-routine/651): write `neg(cost_number)` for `-cost_number`. The service does
not rewrite the query. `yarn verify:rustledger` fails once the engine reads a
minus of NULL as NULL itself; then the entry and this section go.

## BQL `description` with an empty payee or narration

Stock beanquery joins the payee and narration that are not empty:
`* "Shop" ""` has the description `Shop`, `* "" "Rent"` has `Rent`, and
`* "" ""` has an empty one. The pinned engine joins every part that is not
NULL, so the same three read `Shop | `, ` | Rent` and `|`. The query cannot
spell stock's column, because the engine has no `CASE` and no string `+`. So
the shell strips one separator from each end of a selected `description` cell,
bare or aliased (`description AS d`), in the structured and the text result.
A payee or narration that itself starts or ends with `|` loses it as well.

Everything else still reads the engine's text: a `WHERE`, `GROUP BY`,
`ORDER BY` or `DISTINCT` on the column, and an expression over it
(`upper(description)`). `WHERE description = 'Shop'` misses `* "Shop" ""`, and
the groups `Shop | ` and `Shop` stay apart. Filter and group on `payee` and
`narration` instead, which match stock exactly. The stripping can go once an
engine bump joins the parts as stock does (`description-filter` in
`yarn compare:bql-oracle`, w31-routine/161).

## BQL `joinstr()` separator

Stock beanquery joins a set with a bare comma: `joinstr(other_accounts)` reads
`Assets:Bank:Savings,Assets:Cash,Equity:Opening-Balances`, the same as
`bea query`. The pinned engine joins with a comma and a space
(`Assets:Bank:Savings, Assets:Cash, Equity:Opening-Balances`). A set's members
never hold `, `: tags and links have no spaces or commas, and account names
have no spaces. So the shell splits a selected `joinstr(<set column>)` cell on
`, ` and joins it with `,`, bare or aliased (`joinstr(tags) AS t`), in the
structured and the text result. The set columns are `tags`, `links`,
`other_accounts` and `accounts`. A NULL stays NULL and an empty set reads `""`.
Each engine text maps to exactly one stock text, so a `GROUP BY` or `DISTINCT`
on the call keeps the engine's groups, and both separators sort before any
character a member can hold, so an `ORDER BY` keeps its order. The engine sorts
the members, so a transaction tagged `#work #trip` and one tagged `#trip #work`
are one group.

Two things still read the engine's text: a `WHERE` on the call and an
expression over it (`upper(joinstr(tags))`, `length(joinstr(tags))`).
`WHERE joinstr(other_accounts) = 'Assets:Cash,Income:Salary'` matches nothing,
because the engine compares `Assets:Cash, Income:Salary`. Test membership
instead (`WHERE 'Assets:Cash' IN other_accounts`), which agrees with stock.

The engine sorts the members, as stock sorts `other_accounts`. Stock's order for
`tags` and `links` is a Python set's and not stable, so only their separator
can match.

The rewrite can go once an engine bump joins with `,` (`joinstr-filter` in
`yarn compare:bql-oracle`, w31-routine/197). `joinstr()` joins all of its
arguments, so it takes no separator: a second one is joined as text.

## BQL `ORDER BY` on amounts, positions and inventories

The engine orders amounts, positions and inventories as stock beanquery does,
a NULL first (w6/018, w6/m14):

- an amount by its currency, then its number;
- a position by its units currency ranked `USD`, `EUR`, `JPY`, `CAD`, `GBP`,
  `AUD`, `NZD`, `CHF` first, then its cost number, its cost currency and its
  units number;
- an inventory (`sum(position)`, `balance`) by its positions sorted that way,
  a shorter list that agrees so far first, so an empty inventory (a settled
  account) comes first.

It differs in four ways:

- The other currencies of a position rank by name, where stock ranks them by
  the length of their name (so `GLD` and `VHT` rank alike there).
- `MAX()` of a position, or of amounts in more than one currency, reads the
  order above, as `MIN()` does. Beanquery's `max` compares with `>`, which
  Beancount's `Position` and `Amount` leave to their tuple fields: units'
  number first, then its currency, then the cost. So over
  `10 ACME {100.00 USD}` and `5 ACME {120.00 USD}` stock's `MAX(position)` is
  the 10 ACME lot and the service's the 120 USD one. `MAX()` of amounts in one
  currency matches stock.
- An amount beside a NULL (`ORDER BY price` over postings without a price)
  fails in stock with `AttributeError`, and answers here with the NULLs first.
- A call written as a key sorts by a selected column, or an alias, that has the
  function's name: `SELECT currency, number ORDER BY currency(weight)` sorts by
  the `currency` column, and a `LIMIT` then keeps other rows than stock's.
  Parentheses make it the call: `ORDER BY (currency(weight))` (w6/056).

A key need not be selected, over a `FROM (SELECT …)` and in a grouped query too
(`SELECT account FROM #postings GROUP BY account ORDER BY count(*) DESC`,
w6/024). But `SELECT DISTINCT payee ORDER BY date` repeats a payee once per
date, where stock lists each payee once. Group instead:
`SELECT payee, max(date) GROUP BY payee ORDER BY max(date) DESC` (w6/055).

## BQL `ORDER BY` of many keys

The pinned engine finds each `ORDER BY` key by reading the SELECT's columns
in order, twice: in `find_hidden_order_by_targets`, which looks for an item
that already holds the key, and in `sort_results`, whose `find_column` looks
for the column to sort on. When no column name matches the key exactly (an
uppercase or non-ASCII name, or any call, whose function name is looked up
first), `find_column` reads them all again and copies each name into a new
lowercase string. Each key that is not an item adds a hidden column that
later keys read too. The work grows with the keys times the length of the
column names, and nothing ends it early: on a one-line ledger, raw engine, in
process, at the 262,144 bytes backend-v2 lets a query hold,
`SELECT x, x, … ORDER BY y, y, …` took 14.8 s, the same with `X` and `Y`
43 s, and with `Ä` and `Ö` 47 s, each answering no error (w31-routine/382).

The ledger service refuses such a query before the engine reads it
(`order-by-lookups.ts`). Each SELECT is measured on its own: its `ORDER BY`
keys times the characters of its SELECT, `GROUP BY` and `ORDER BY` lists, with
a `*` counted as the columns it stands for (128 over a table, `#postings`
having 31 columns; the width of the SELECT list over a `FROM (SELECT …)`).
Past 2,000,000 the query is refused, naming the keys, the width and the
limit. `bqlComplexityRefusal` checks the query as written on the request
thread, and the worker checks again the text it hands the engine. At the
limit the slowest shapes measured add about 40 ms of lookups per engine run;
past it, the refusal takes about 0.1 s at the size cap. Queries people write
sit thousands of times below it: 15 keys over a 100,000-character SELECT
list still answer (`order-by-lookups.test.ts` checks both sides of the
limit).

Not yet reported upstream; the report needs the owner's authorization.
Upstream `main` reads the columns the same way (checked 2026-12-05). The
report, for the owner to file at `rustledger/rustledger`:

> **ORDER BY resolves each key with a linear scan of the columns, so a long
> SELECT list with many ORDER BY keys takes quadratic time.** With 0.24.0,
> `SELECT x, x, … ORDER BY y, y, …` of 262,144 bytes (43,690 items, 43,690
> keys) on a one-line ledger takes about 15 s and returns no error; with
> uppercase or non-ASCII names about 45 s. In `executor/execution.rs`,
> `find_hidden_order_by_targets` runs `query.targets.iter().any(…)` once per
> key and adds a hidden target for every key it misses, duplicates included.
> In `executor/sort.rs`, `sort_results` calls `find_column` once per key,
> which scans every column and, when no name matches exactly, scans again
> with `c.to_lowercase()`, one allocation per column; a function key does
> this for `func.name` before its full spelling. Building the exact and
> lowercased name → first-index maps once per `sort_results` call, matching
> targets through a map keyed by expression and alias, and reusing the
> hidden column of an identical earlier key makes each of these linear.

Once a release resolves keys in linear time, the limit can rise or go.

## BQL `*` beside other items

Stock beanquery reads `*` only as a SELECT's whole list: `SELECT *, date` and
`SELECT *, *` are its syntax errors. The pinned engine also takes a `*` beside
other items, and builds a column for every column each `*` stands for: the
table's (6 for the default table, 31 for `#postings`), or those of its
`FROM (SELECT …)`. So stars over a subquery multiply its columns, nested
subqueries multiply again, and nothing bounds the product. On a one-line
ledger, raw engine, in process, `SELECT *, …(1,000) FROM (SELECT x, …(8,000))`,
18 KB, built 8,000,000 columns in about a second and up to 330 MB, answering
no error. At the 262,144 bytes backend-v2 lets a query hold, 200 stars over a
subquery of 87,000 columns built 17 million in 2.5 s and 1.2 GB, and 2,000
stars trapped the instance (`unreachable`) after 23 s and 3.9 GB (w31-routine/383).
Each row of the ledger costs as much again: 131,072 columns took about 0.1 s
over one transaction's two postings, and 0.6 to 1 s over twenty.

The ledger service refuses such a query before the engine reads it
(`star-columns.ts`). Each SELECT counts its columns: one for each item, a `*`
over a table as 31, and a `*` over a `FROM (SELECT …)` as that SELECT's
columns. Past 131,072, as many columns as a query of the size cap can name at
two bytes each, the query is refused, naming the columns and the limit. No
query stock answers reaches it, since stock takes a `*` only alone; nor does
one `*` beside other items, or stars over tables within the request thread's
2,000 operators. `bqlComplexityRefusal` checks the query as written on the
request thread, and the worker checks again each text it hands the engine. At
the size cap the refusal takes about 0.1 s. `yarn verify:rustledger` checks
both sides of the limit on the live engine (`scripts/star-columns.ts`).

Not yet reported upstream; the report needs the owner's authorization.
Upstream `main` builds the columns the same way (checked 2026-12-05 at
`e94ad99`). The report, for the owner to file at `rustledger/rustledger`:

> **Each `*` beside other targets expands to every column of a FROM
> subquery, so a short query builds a product of columns with no bound.**
> With 0.24.0, on a one-line ledger,
> `SELECT *, *, …(1,000) FROM (SELECT x, …(8,000))` (18 KB) builds 8,000,000
> columns in about a second and returns no error; 2,000 stars over a subquery of 85,000 columns (262 KB) trap the
> instance with `unreachable` after 23 s and 3.9 GB. Nested subqueries
> multiply again, and every row of the ledger repeats the cost. The grammar
> takes a `*` beside other targets as an extension (`parser/grammar.rs`,
> `target`), and in `executor/execution.rs`
> `resolve_subquery_column_names` and `evaluate_subquery_row` extend the
> names and every row by all the inner columns once per `*` target. Counting
> the expanded targets before any row is evaluated, and refusing a SELECT
> past a limit, or taking `*` only as the whole target list as bean-query
> does, would bound it.

Once a release bounds the expansion and `verify:rustledger` shows it, the
limit can go.

## BQL work on every row

The pinned engine evaluates a SELECT's expressions on every row it reads: its
columns, its `WHERE`, `GROUP BY` and `ORDER BY` keys, its `HAVING` and the
filter of its `FROM`; a `BALANCES` or `JOURNAL` statement reads its `FROM` on
every entry. It keeps the columns of each row it answers. Every part of those
expressions costs it something on every row, so a query's work is its size
times the rows, and the limits above bound only the first factor. In process,
through the worker's query path:

- `SELECT date, …(43,000)` (258 KB) took 2.2 s and 1.2 GB over 100 postings,
  and over 1,000 trapped the instance (`unreachable`) after 45 s; 52,000
  `GROUP BY` keys over 1,000 postings took 4.8 s and 2.1 GB (w31-routine/384).
- `SELECT date WHERE account IN ('x', …(52,000))` (260 KB) took 0.94 s over
  100 postings, 4.2 s over 1,000 and 18.8 s over 5,000: the engine builds the
  list again on every row and compares the row with each element in turn,
  about 40 ns an element (w31-routine/385). A list in a SELECT item, an `ORDER BY`
  key, a `FROM` filter or a `JOURNAL … FROM` costs the same on each row or
  entry it reads, and a call's arguments a little less.
- `SELECT '…'` with a 250 KB literal took 0.5 s over 1,000 postings and
  11.7 s over 5,000, the literal copied into every row (w31-routine/385).

A `LIMIT` spares nothing: 52,000 columns with `LIMIT 1` over 1,000 postings
took 1.6 s and 1.8 GB, every row built before the first was kept. A narrow
query costs the same per value: `SELECT *` over 100,000 postings took 4.6 s
and 1.4 GB.

The worker refuses such a query before the engine reads it (`row-work.ts`,
`rowWorkRefusal`). It counts the units of work a query does on each row,
over all of its text: each word, literal and operator is one, so each
element of an `IN (…)` list is one; a string literal is one more for each
16 bytes past its first 64; each string a `subst()`, `upper()`, `lower()` or
`joinstr()` call can build counts as a literal of its bytes, a value read
from the ledger as 64 (next section); and each column a SELECT builds, a `*`
as in the section above, and each `GROUP BY` and `ORDER BY` key, is 8 more.
A unit is about what one `IN (…)` element costs on one row, and a date column
about eight. A query of at most 1,024 units is answered over any ledger: about four
times `SELECT *` over `#postings` (252), so its cost grows with the ledger
alone. An `IN (…)` list of 200 accounts does 213 and the widest query in the
BQL oracle corpus 515. Past 1,024, the units times the rows of the ledger's
largest table (its postings, or its entries where they are more) may not pass
16,777,216, and the refusal names the units, what they count, the rows, their
product and the limit. At the limit 52,000 `IN (…)` elements over 322
postings answer in about 1.6 s in process, and 1,864 dates on each of 1,000
postings in 0.7 s (as many positions in 1.3 s). Only the worker knows the rows, so the request thread
does not check this; the worker reads them once per cached ledger, and only
for a query past 1,024. `yarn verify:rustledger` checks both sides of the
limit on the live engine (`scripts/row-work.ts`), and an `IN (…)` list of 200
accounts over 100,000 postings answering in about 0.7 s.

Not yet reported upstream; the reports need the owner's authorization.
Upstream `main` evaluates a set literal the same way (checked 2026-12-05 at
`e94ad99`, `executor/operators.rs`). The reports, for the owner to file at
`rustledger/rustledger` with the two above:

> **A query's result has no size bound, and running out of memory traps the
> instance instead of returning an error.** With 0.24.0, `SELECT date, …`
> naming 43,000 columns (258 KB) over 1,000 postings builds 43 million values
> and traps with `unreachable` after 45 s; over 100 postings it takes 2.2 s
> and 1.2 GB. A `LIMIT` does not help, since every row is built first, and
> `GROUP BY` keys cost the same. Counting the targets and keys before
> evaluating, and returning an error once targets × rows (or the bytes the
> result holds) pass a limit the caller can set, would let a host bound a
> query's work without guessing the engine's row count.

> **`x IN (…)` builds its list on every row and compares the row with each
> element, so a long list costs its length times the rows.** With 0.24.0,
> `SELECT date WHERE account IN ('x', …)` with 52,000 elements (260 KB) takes
> about 18 s over 5,000 postings. In `executor/operators.rs` the right
> operand is evaluated for each row (`evaluate_expr(&op.right, ctx)`) and
> `value_in` searches the resulting `Value::Set` with `iter().any`.
> Evaluating a set of literals once per query and searching it by hash would
> make each row's test constant time.

Once a release bounds a query's result and searches a literal set in
constant time, and `verify:rustledger` shows it, the limit can go.

## BQL strings a call builds

The pinned engine builds a call's whole string before it returns it, and
running out of memory traps the instance. Four functions build a string
longer than their longest argument. `subst(pattern, replacement, text)`
writes the replacement for each match, so a pattern that matches each
character can write `text × (replacement + 1)` bytes; a `\g<0>` or `\1` in
the replacement copies a match (0.24.0 read `$0` and `$1` so; since 0.25, as
in stock, they are literal text), and nested calls, or a `FROM (SELECT …)`
column read by another call, multiply again. `upper()` and `lower()` map a
character to up to three (`ΐ`, two bytes, becomes six), and `joinstr()`
writes all of its arguments, an inventory, a position or an entry as its
text. Every other function returns at most its longest argument, a value the
ledger holds or a short scalar, and `+` adds numbers only.

Since 0.25 the engine refuses a `subst()` pattern that can match the empty
string (`^`, `$`, `x*`, `''`): `invalid regex '^': it uses a pattern that can
match an empty string (Python's re.sub replaces empty matches differently)`.
Stock answers these, and 0.24.0 did, but not always as stock: `subst('e*',
'E', 'here')` was `EhErE` where Python's `re.sub` gives `EhEErEE`. The service
serves the refusal as the engine writes it, and `verify:rustledger`
(`scripts/string-output.ts`) fails once an engine bump answers one again
(w6/m14). The engine also refuses, by name, the pattern syntax it lacks and
Python has: lookahead, lookbehind, a backreference inside the pattern, an atomic
group, a possessive quantifier and `(?x)`. `~`, `grep()`, `grepn()` and
`findfirst()` refuse lookahead and backreferences the same way. The rest of `subst()` answers as stock:
groups, escapes, literal `$`, a refused replacement, and NULL for a NULL subject
(`verifySubst`, w6/029). With 0.24.0, in process, raw engine:

- `SELECT subst('', '<40,000 × x>', '<40,000 × y>') LIMIT 1`, an 80 KB query,
  built about 1.6 GB and trapped the instance (`unreachable`) in under a
  second over two postings (w31-routine/386).
- Thirty nested `subst('.+', '$0$0', …)` around `narration`, 654 bytes,
  trapped it after 12 s and 3.5 GB.
- `SELECT subst('', '<64,000 × x>', narration)` over 2,000 postings answered
  in 1.6 s with 3.1 GB, 384 KB in each row.

A string of 16 MiB takes the engine about 10 ms to build, and one of 268 MB
about 150 ms, on each row.

The ledger service refuses a call that can build more than 16,777,216 bytes
on one row before the engine reads the query (`string-output.ts`). It reads
each call's arguments once, from the innermost out: a literal counts as its
bytes, a nested call as what it can build, a `FROM (SELECT …)` column as its
SELECT's longest item, and any other column or value read from the ledger as
the longest such value. `bqlComplexityRefusal` counts those as 64 bytes on
the request thread; the worker checks again each text it hands the engine,
with the longest values this ledger holds: every string of one directive,
its field names included, and for what `joinstr()` writes of an inventory,
a lot for each posting at cost. It reads them once per cached ledger, and
only for a query that calls one of the four functions within the limit with
short values. The refusal names the call, its position, the bytes it can
build and the limit. The repro is refused in under a millisecond on the
request thread. At the limit `subst('', '<4,095 × x>', '<4,095 × y>')`
builds 16,777,215 bytes in about 10 ms on each row, and the BQL oracle's
string calls build at most 192 bytes with short values. What the calls build
on each row also counts in the work above, so 4,095 × 4,095 is answered over
two postings and refused over 1,000. `yarn verify:rustledger` checks both
sides of the limit on the live engine (`scripts/string-output.ts`).

Not yet reported upstream; the report needs the owner's authorization.
0.25.0 (and upstream `main`, checked 2026-12-05 at `e94ad99`,
`crates/rustledger-query/src/executor/mod.rs`) reads `subst()` with Python's
`re.sub` syntax (`\1` and `\g<name>` copy a group, `$1` is literal text) and
refuses a pattern that can match the empty string, but still builds the whole
result. The bound above holds for either syntax. The report, for the owner
to file at `rustledger/rustledger` with the ones above:

> **`subst()` builds its whole result with no bound, so a short query builds
> gigabytes and traps the instance.** With 0.24.0,
> `SELECT subst('', '<40,000 × x>', '<40,000 × y>') LIMIT 1` (80 KB) on a
> two-posting ledger builds about 1.6 GB and traps with `unreachable` in under
> a second; thirty nested `subst('.+', '$0$0', …)` around `narration` (654
> bytes) trap after 12 s and 3.5 GB. On `main` the `SUBST` arm of
> `executor/mod.rs` returns `re.replace_all(s, template).into_owned()`:
> refusing a pattern that matches the empty string stops the first shape but
> not `subst('.', …)`, or a replacement that repeats `\g<0>`. Counting the
> matches times the replacement's length before building, or building into a
> buffer that returns an error once it passes a limit the caller can set (and
> the same for `upper`, `lower` and `joinstr`), would bound it, as would the
> result-size limit asked for above.

Once a release bounds what a call builds and `verify:rustledger` shows it,
the limit can go.

## BQL `accounts`, `other_accounts`, `entry.accounts` and `findfirst()`

0.24 read these unlike stock beanquery, and the query path rewrote
them: `accounts` on `#entries` was empty but for a transaction (w31-routine/249),
`other_accounts` of a transaction that names an account twice left that
account out and repeated the others (w31-routine/304), the default table's
`accounts` listed an account once per posting (w31-routine/352), and
`findfirst()` matched anywhere in a value and in any case (w31-routine/253). It
also read a posting's `entry.accounts`, and any name stock's transaction
lacks, as NULL with no error (w31-routine/631). Since 0.25 the engine reads
them all as stock does and refuses an unknown attribute, and the rewrites are
gone (w6/m14). `yarn verify:rustledger` pins each, and `verifyFindfirstSets`
(w6/034) pins `findfirst()` over tags and links: the first match in name
order, flags and refused patterns.

## BQL `BETWEEN`

Stock reads `x BETWEEN low AND high` as NULL when `x` is NULL, so the row
drops out of a `WHERE`. The pinned engine refuses the whole query
(`type error: cannot compare values`) as soon as the operand is NULL on one
row: `payee` on a transaction without one (w23-routine/191), `cost_number` or
`cost_date` on a posting held without a cost, and `number(price)` on one
without a price (w31-routine/298). Every real ledger has such rows, so
`WHERE cost_number BETWEEN 100 AND 200` failed where stock and `bea query`
answer. Its `>=` and `<=` read NULL, which does not match.

The query path runs the ordering pair instead (`bql-between.ts`):

```sql
-- WHERE cost_number BETWEEN 100 AND 200
WHERE (cost_number >= 100 AND cost_number <= 200)
```

BETWEEN is inclusive on both ends, so this is the same predicate, and the
parentheses keep the surrounding `AND`, `OR` and `NOT`. In `WHERE`, `HAVING`
and a `FROM` filter the rows are stock's, and `NOT x BETWEEN …` keeps the rows
where `x` is NULL, as stock's `NOT` does. The rewrite applies to a bare or
dotted column, a function call (`number(price)`, `year(cost_date)`,
`getprice('EUR', 'USD', date)`), or one wrapped in balanced grouping
parentheses (`(payee)`, `((payee))`, `(entry.payee)`, `(lower(payee))`),
between two literals — strings, numbers with an optional minus sign, or dates —
optionally wrapped in balanced grouping parentheses (`('A')`, `(1)`, `(-5.5)`,
`(2026-01-01)`) (w31-routine/532). Anything else is left as written:

- An operand or a bound that an operator takes into a larger expression
  (`2 * x BETWEEN 1 AND 5`, `(x + 1) BETWEEN 1 AND 5`, `x BETWEEN 1 AND 100 + 5`),
  or a bound that is a column or a call. These still meet the engine's refusal
  on a NULL row. Write the pair yourself.
- A number or date `BETWEEN` right after `FROM`. That filter reads entries,
  whose number and date columns are never NULL.

Selected or sorted, the pair reads NULL for a NULL `x`, as in stock:
`SELECT account, cost_number BETWEEN 100 AND 105 AS held` shows NULL on a cash
posting (0.24.0 showed `false`). `yarn verify:rustledger` fails
its "raw engine still refuses BETWEEN over a NULL" checks once an engine bump
answers it. The rewrite can go then.

## BQL `AND` and `OR`

`AND` and `OR` stop at the side that decides them, as stock's do. A side that is
needed still fails the query. With a NULL they read as stock's: `NULL AND FALSE`
is NULL, `FALSE AND NULL` is `false`, and `NULL OR TRUE` is `true` (w6/037).

Stock refuses an unknown column or function on a skipped side too. The engine
never reads that side, so the query answers: `WHERE account = 'none' AND
nosuchcol = 1` reads no row, and `WHERE TRUE OR nosuchcol = 1` every row. A
misspelled name can look like an empty answer.

## BQL `BALANCES` order

Stock's `BALANCES` is not unordered. Beanquery expands
`BALANCES [AT f] [FROM …] [WHERE …]` (`transform_balances`) to
`SELECT account, sum(f(position)) … GROUP BY account, account_sortkey(account)
ORDER BY account_sortkey(account)`. `account_sortkey` keys an account by its
root's place among the ledger's `name_assets`, `name_liabilities`,
`name_equity`, `name_income` and `name_expenses` options, then by its name. So
stock, Fava and `bea query` list the balance sheet, then the income statement:
Assets, Liabilities, Equity, Income, Expenses.

0.24 listed the rows by name alone, and the query path sorted them by stock's
key (w31-routine/268). Since 0.25 the engine orders them as stock does, renamed
roots included, and the sort is gone (w6/m14). Stock names the column after
its expansion (`SUM((position))`), and the service `balance`.
`verifyStockBalancesOrder` pins the order.

## BQL answers that differ from stock

`yarn compare:bql-oracle` replays about 650 queries and lists each one the
engine answers otherwise than stock beanquery 0.2.0
([`scripts/bql-oracle`](scripts/bql-oracle/README.md)). The service does not
rewrite them. These answer without an error, so check for them when a figure
looks wrong:

| Query                                                                                                       | Here                                                                | Stock              | Write                                                         |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------- |
| `splitcomp(account, ':', -1)`                                                                               | the first component: a negative index reads as 0                    | the last component | `leaf(account)`                                               |
| `parse_date('12/31/25')`                                                                                    | `0025-12-31`                                                        | `2025-12-31`       | `parse_date('12/31/25', '%m/%d/%y')`                          |
| `getprice('eur', 'usd')`                                                                                    | NULL: a currency is looked up as written                            | the EUR price      | `getprice('EUR', 'USD')`                                      |
| `getprice(currency, 'USD', cost_date)`, `convert(units(position), 'USD', cost_date)` where the date is NULL | the latest price                                                    | NULL               | `WHERE cost_date IS NOT NULL`                                 |
| `only('USD', units(sum(position)))` of an account that holds none, or whose balance nets to zero            | NULL                                                                | `0 USD`            | `coalesce(number(only(…)), 0)`                                |
| `sum(x)` of a group whose `x` are all NULL: `sum(cost_number)` with no cost, `sum(price)` with no price     | NULL, so `HAVING sum(cost_number) = 0` does not list the group      | `0`, or empty      | `coalesce(sum(cost_number), 0)`, in `HAVING` too              |
| `cost_label` of a posting held without a cost                                                               | NULL, as for a lot without a label                                  | `''`               | `WHERE cost_number IS NULL` for the postings without a cost   |
| `parent('Assets')`, and `leaf('')`                                                                          | NULL, and `''`                                                      | `''`, and NULL     | `parent(parent(account)) IS NULL` for a two-component account |
| `WHERE entry_meta('check') = '1234'` over `check: 1234`                                                     | no row: the value keeps its own type (number, date, boolean)        | the row            | `= 1234`, without quotes                                      |
| `date = '2026-06-03'`, `date IN ('2026-06-03', …)`, `year = '2026'`, `number = '10.00'`                     | no row, and every row with `!=` or `NOT IN`: neither is converted   | refused (not `IN`) | `date = 2026-06-03`, `year = 2026`, without quotes            |
| `tags = 'trip'`, `links = 'inv-1'`                                                                          | no row, and every row with `!=`                                     | refused            | `'trip' IN tags`                                              |
| `position = 60.00`, `units(position) = 60.00`                                                               | no row, and every row with `!=`                                     | refused            | `number(units(position)) = 60.00`                             |
| `SELECT account, date, count(*) GROUP BY account`                                                           | the first row's `date` for a column neither grouped nor aggregated  | refused            | `first(date)`, `max(date)`                                    |
| `GROUP BY balance`, `GROUP BY units(balance)`                                                               | one group of every row                                              | refused            | `SELECT DISTINCT units(balance)`                              |
| `GROUP BY units(position)`, `SELECT DISTINCT number` where one number is written `4.5` and `4.50`           | two rows, one for each spelling (`GROUP BY number` makes one group) | one row            |                                                               |
| `round(12.5, 2)`, `0.00 * 2`                                                                                | `12.5`, `0`: the value without stock's places, and never `-0`       | `12.50`, `0.00`    | `round(12.5, 2) + 0.00`, a zero with the places you want      |
| `SELECT 2026-06-31`, a date that is no calendar day                                                         | the number 1989 (`2026 - 6 - 31`)                                   | refused            | a real date                                                   |

These are refused, where stock answers:

- `'a' + 'b'` ([concatenation](#bql-string-concatenation)), a minus of a NULL
  ([`neg()`](#bql-minus-of-a-null)) and a computed integer argument
  ([`int(…)`](#bql-integer-arguments-to-substr-round-and-root)).
- `date_part()` of `'isodow'`, `'isoweekday'`, `'isoyear'`, `'epoch'`,
  `'decade'`, `'century'` or `'millennium'`, and `date_trunc()` to `'decade'`,
  `'century'` or `'millennium'`.
- `open_meta(account)` without a key: write `open_meta(account, 'key')`. And
  `repr(x)`: write `str(x)`.
- `entry_meta('due') < '2026-10-01'` over a date: compare it with a date,
  `< 2026-10-01`.
- `sum()` of an inventory, such as `sum(balance)` or `sum(total)` over a
  subquery's `sum(weight) AS total` (w31-routine/668): sum one row per currency.
  Select `currency(weight) AS currency, sum(number(weight)) AS total` in the
  subquery and group by `currency` in both. `only('USD', sum(weight)) AS total`
  answers for one currency and leaves the others out. `convert(…, 'USD')` in
  the subquery is refused too where a currency has no price.

`date >= '2026-06-01'` and `position > 50` are refused, as in stock (`cannot
compare values`), and the refusal says what to write (w31-routine/671).

A table of postings lists a transaction's postings as written, with a blank leg's
first currency in its place and the others after every written posting. Stock
books one currency group at a time and lists them so, and it books a lot a sale
takes whole at the lot's own units (`-6.0` for a sale of `-6`). The running
`balance` and a `LIMIT` inside such a transaction can differ.

## BQL on a ledger with a `pad`

A ledger with a `pad` is queried as written (w6/m14). One with a handled Fava
plugin, a document found in a folder of `option "documents"`, a transaction the
engine could not book or a line it could not parse is not. Its parsed entries,
with the padding the statements show, are written out again as one file, in the
order the reports list them, and the query runs over that file (w21/323,
`queryStreamOf`).

The engine books that file again (w23-routine/541). Each posting names its lot
by then, so every account but an `AVERAGE` one is written under `NONE`, which
matches no lot: a sale listed above the same-day purchase it took, in another
file, reads as it was booked. It was refused there, and every query answered no
rows and no error. `PRINT` and `#accounts` still give the method each account
states. An `AVERAGE` account keeps its method, since BQL merges the lots of one.
Where the engine refuses a sale from such an account, the file is written once
more in the order of booking, with those sales at `{}`, and a day's rows come in
that order. A file it refuses all the same answers with an error that says so
and names the entry's file and line, as when `amortize_over` spreads a purchase
over months after a sale took the average of all of it. Only then is a ledger
with no plugin parsed once more, to place its entries. A ledger queried as
written pays nothing for this. One of 37,000 transactions that is written out
takes about 0.35 s for the first query and 35 ms for the next, as before; the
first on `#accounts` takes as long again, and the first on a ledger written out
twice about 1.3 s.
`scripts/kept-behaviour.ts` pins the rows.

A price below zero (`10 EUR @ -1.10 USD`) is an error the engine reports, and it
keeps the entry but answers no query over a file that states one. So the file has
the price without its sign (w31-routine/666), as stock reads it: `price` and
`weight` are stock's, and no balance changes, since the amounts are booked by
then. The journal keeps the sign.

An account typed with a no-break or full-width space after it
(`Assets:Cash<U+00A0>`) names another account, as in stock, so the file and the
plaintext export keep that space (w31-routine/667): only a space or a tab at a
line's end is layout.

The engine's parse turns a number or a date in metadata into text, so writing
the entry out again cannot tell `ref: "00123"` from `ref: 00123`. The service
reads that from the source, by the entry's date, the key and the value
(`source-meta-quoting.ts`). So `entry_meta('ref')` stays the string `"00123"`,
and a bare `3` or `2025-03-01` stays a number or a date, with or without a
pad, as in stock. A transaction written `* "" "Rent"` keeps its empty payee,
so `WHERE payee = ''` finds it on both (w31-routine/179). If one key has the same
value written both ways on one date, the value is read as a number or a date
when it looks like one. The plaintext export reads the source the same way,
so `invoice: "00123"` is exported quoted, and a date-shaped value that is no
calendar day (`"0000-00-00"`, `"2026-02-30"`) is always quoted, since stock
refuses it bare (w31-routine/257). A value written as a tag (`po: #0007`,
`day: #2026-12-03`) is the string after its `#` in stock, and the engine hands
over that text, so it is read and exported as quoted text too (w31-routine/414).

The file is built once for each cached parse, not once for each query. On a
4.3 MB ledger of 37,000 transactions, each with two quoted number-shaped
values, a query once the parse is cached takes about 170 ms. The same ledger
without its pad, queried as written, takes about 195 ms (in process,
Node 22).

On a ledger queried as written, `FROM entries` and `PRINT FROM` list the pad
beside its padding transaction (`flag = 'P'`), as stock does (w6/m14). The file
of a ledger that is written out holds the padding transaction and no `pad` line.
The padding carries no metadata, where stock gives it a copy of its pad's, and
its postings the balance's (w31-routine/350).

One gap remains: `filename` and `lineno` are refused there. Since 0.25 the
engine reads an entry's file and line from where its text sits, so a ledger
queried as written answers stock's (each posting's own line on the postings table), but
over the written-out file each would name that file,
`__plugin_transformed__.bean`, and a line of it, and `WHERE filename ~ '…'`
would match no row (w6/m14). The snapshot keeps each entry's place, not each
posting's. So a query there that reads either, as a column, `"lineno"`, or a
`'filename'` or `'lineno'` key of `entry_meta()`, `meta()`, `any_meta()` or
`getitem()`, is refused with a message saying why
(`materialized-locations.ts`; `count(meta)` and `meta IS NOT NULL` read
neither and are answered), and the two keys leave its `meta` and `entry`
cells, as 0.24 had neither. A `SELECT *` over `#entries`, the one table whose
`*` lists both, answers with each entry's own place from the snapshot, NULL
for an entry a plugin made. A name an alias gives another item (`payee AS
filename`) is that item. `yarn verify:rustledger` checks the answers over
included files (`verifySourceLocations`, w6/026).

On a ledger queried as written, the engine still reads the two keys as NULL,
where stock has them, in a few lookups: `entry_meta()`, `meta()` and
`any_meta()` over a named postings table (`FROM postings`, `FROM #postings`),
`open_meta(account, 'lineno')`, and the `meta` of `#transactions` and `#notes`.
A filter such as `WHERE entry_meta('filename') ~ 'x'` matches no row there.
Select from the default table, or read `filename`, `lineno`, `meta['lineno']`
or `entry.meta['lineno']`, which answer over a named postings table too.

## Entry Context of an entry a plugin adds

Beancount's own plugins run inside the engine, so the entries they add carry
no provenance: an `implicit_prices` price, an `auto_accounts` or
`currency_accounts` open, a `close_tree` close, a `check_closing` or
`check_drained` balance. The journal listed each with a hash, and Entry
Context and every source write answered `NOT_FOUND` with a hint to read a
fresh hash from that same journal (w31-routine/440).

Fava 1.31 opens all of them. It shows a drawn price on its transaction's text
and a drained balance on its close's, because stock gives each that entry's
file and line; the others are placed at `<auto_accounts>`-style locations
and show no text. `pluginEntrySources` (`plugin-entry-sources.ts`) names the
entry each one comes from: the transaction that draws the price, the first
entry that names an opened account, the topmost close above a closed one,
the close the day before a balance, or else the transaction the day before
that posts to its account. Entry Context opens the entry on the first of
these with text, with `generated_from` set to its hash, as for padding. One
with none opens with an empty slice. Its edit, delete or move is refused
(`OPERATION_NOT_ALLOWED`) and never acts on the entry it comes from. A hash
the journal does not list is still `NOT_FOUND`. `scripts/plugin-entry-context.ts`
checks each plugin on the live engine.

## Entries `forecast` and `amortize_over` generate

The two plugins generate at most 100,000 entries in one ledger, counted across
all of its `plugin` lines (`plugins/copy-budget.ts`). The first template or
transaction whose copies do not fit, and every one after it, stays as written,
and each pass that leaves some reports one error with their number. `bea`'s
plugins keep the same limit and message, counted per `plugin` line. At most
10,000 plugin errors are listed; a last one counts the rest.

## `collapse-pattern` values

The options read lists the ledger's `collapse-pattern` values as written, from
the first 32 such entries. It leaves out one Python cannot compile, as Fava does,
and one too complex to match (`pattern-complexity.ts`), such as
`.*Trade.*:V.*`; `Trade.*:V` collapses the same accounts. Fava's idiom for a
depth, `.*:.*:.*`, works at any depth.

## Metadata a `pushmeta` pushes

The engine adds the `pushmeta` stack's metadata to a transaction, under the keys
the transaction writes itself, and to no other directive, as stock's grammar
does (w31-routine/028, w31-routine/370). The writers follow: a move
(`scripts/entry-move.ts` checks it) writes a scope's keys onto a moved
transaction only, and backend-v2's `appendLedgerText` under an appended
transaction only.

## `option "plugin_processing_mode" "raw"`

Stock's loader runs three steps of its own around a ledger's plugins:
`beancount.ops.documents` before them, `beancount.ops.pad` and
`beancount.ops.balance` after. Raw mode runs only the plugins the entry point
declares, and the engine does the same (w21/656, w31-routine/371):

| Step named in raw mode                            | What runs                                                    |
| ------------------------------------------------- | ------------------------------------------------------------ |
| none                                              | no padding, no pad or balance errors (E2001–E2004)           |
| `beancount.ops.pad`                               | the padding and the pad errors (E2003, E2004)                |
| `beancount.ops.balance`                           | the balance verdicts (E2001, E2002), checked with no padding |
| `beancount.ops.pad`, then `beancount.ops.balance` | both, as in the default mode                                 |
| `beancount.ops.balance`, then `beancount.ops.pad` | the padding, with every balance checked before it            |

In the default mode a named step runs a second time at its line, as in stock:
`plugin "beancount.ops.pad"` adds an `Unused Pad entry` and
`plugin "beancount.ops.balance"` repeats a failure. One difference remains:
the service itself finds the files of `option "documents"`, so a raw-mode ledger
lists them without naming `beancount.ops.documents`. `yarn verify:rustledger`
(`verifyRawPluginMode`) checks that raw mode pads and checks nothing.

## A position that nets to zero: its decimal places

Stock's `Inventory` removes a position whose units net to zero, so the next
amount starts at its own decimal places: after `28.050 USD` and
`-28.050 USD`, a `-21.75 USD` lunch holds `-21.75 USD`. Python's `Decimal`
keeps the wider places of a sum. The engine keeps a cost-less position at zero,
at the places it had (upstream does so on purpose: #2385 removes only a lot held
at cost), so there the lunch reads `-21.750 USD` (w31-routine/357).

The reports read stock's places: `LotInventory` (`lot-inventory.ts`), behind
the trial balance, balance sheet, income statement and interval totals, removes
a lot that nets to zero, as Fava's `CounterInventory` does, and so do the
account journal and Entry Context's balances (`journal-running-balance.ts`).
The engine's own figures keep the wider places, with the same value: a BQL
inventory cell (`balance`, `sum(position)`, `BALANCES`), a padding after such a
zero on some ledgers, and the figure of a failed balance assertion.

## Source labels: same-day twins in two files

Two entries alike but for the file they are written in share a content hash,
so an entry's ID tells them apart by an occurrence number, counted in the
order the stream lists them: stock's, by line number with no file in the key.
The source probe, which gives each ID its file and line, read the engine's
load order instead. With the same `document` on line 2 of `books/a.bean` and
line 1 of `other/c.bean`, or on line 5 of `main.bean` and line 1 of a file it
includes, each twin took the other's file and line: its Entry Context, its
edit and delete, the path a document resolves to, the Journal's order of the
two rows, and the file a `document*` value links to, where Fava's
`statement_path` opens the copy stock lists first (w31-routine/390). The probe's
entries are now put in the stream's order, read from the lines of the files
the engine booked, before they are numbered. Every kind was affected alike.
Twins on one line of two files keep load order.

`verifyCrossFileTwinSources` (`scripts/cross-file-twin-sources.ts`) pins
stock's file and line for each row of twin documents, notes, events, prices,
balances, opens and transactions in both layouts, with the file each edit and
delete touches and Fava's linked file with and without
`fava.plugins.link_documents`, and fails its "raw engine still lists a day's
documents from two files in load order" check once an engine bump sorts as
stock does.

## Validation: what the service adds to the engine's errors

The ledger's errors are the engine's: its parse errors (`P…`), its booking and
validation errors, and those of Beancount's own plugins, which run inside it.
Most of what `bean-check` refuses the engine refuses too, in its own words: an
unquoted booking method (`open Assets:Stock ABC STRICT`) or one that is no
`Booking` name (`"fifo"`), a second `commodity` for a currency, a metadata key
written twice, a negative price, an account with a colon after it. Where they
part, the service follows the engine. `checkLedger`, the errors
reads and every write's preview list the same errors.

`parseLedgerFiles` (`engine.ts`) changes them where the engine lacks what the
service knows:

- **An account opened again after its close** is active from that open until its
  next close, as stock's `validate_active_accounts` reads it, with a day's opens
  before its other entries and its closes after them (`active-accounts.ts`,
  w31-routine/454, w23-routine/538). The engine keeps the first open and the
  first close, so its errors about the account are dropped on the days it is
  active. The second open keeps its error (`Account … is already open`), as do a
  posting between the close and that open and one after the next close.
- **A transaction that is not booked moves no pad and no balance**, as in stock,
  which books before its pad plugin and its balance checks run. The engine's
  balance and unused-pad errors leave it out, but its padding counts it. When one
  posts to a padded account, or to one below it, the entries are written out
  without the refused ones and the padding is taken from a second run over that
  (`postsToPadded`, `expandTransformedPads`, w31-routine/195); every error stays
  the first run's, on its line. On a ledger of 37,000 transactions that parse
  takes about 640 ms instead of 280 ms; any other ledger is parsed once.
- **With a handled Fava plugin** the checks that follow the plugins run again,
  over the booked entries it leaves. An error of booking, and any other on a
  transaction that is not booked, stays the first run's, on its line
  (w23-routine/541). Those checks read a copy of the entries, in which each
  weighs what it weighed when it was booked (w23-routine/544): the copy states a
  total cost or price as a total, since the quotient cut to 28 digits would
  leave a right purchase unbalanced by `1E-26`. The engine hands over a `@@`
  price only as the quotient, so that total is the product rounded by no more
  than the quotient's last digit. A `@` price written out to 28 digits looks the
  same, and a residue that size on it is not reported beside a plugin. BQL's copy
  keeps the cost per unit, by which it tells lots apart.
- **A file's place** in an error ([below](#errors-the-file-and-line-they-name)).
- **What only the service knows** adds or rewords an error: a root option the
  reports refuse ([below](#validation-an-account-name-stock-refuses)), a budget
  or a `fiscal-year-end` Fava cannot read
  ([below](#validation-a-budget-fava-cannot-read)), a document file or root the
  repository lacks (`document-validation.ts`), a file that is not UTF-8 text
  (`undecodable-sources.ts`), and a managed price include that is refused or
  down (`url-include-errors.ts`).

`close_tree` keeps a written close only of an account it sees opened, as in
stock, so a parent no `open` names is in no account list
(`scripts/close-tree-dropped-closes.ts`, w31-routine/310).

A blank posting whose transaction already balances is dropped, as in stock, but
the engine still checks its account: one never opened is an error at the
transaction, where `bean-check` reads it clean (w31-routine/356).

Structured `addLedgerEntries` checks more before it reads a file. It refuses a
negative `price` or `totalPrice` and a `cost` whose currency differs from its
price (`src/api/entries.ts`), and a transaction that does not balance, which it
weighs as stock does (`transaction-balance.ts`). One blank posting with no
residual left to fill is written as sent (w31-routine/456).

## Validation: an account part that starts with another script's digit

Stock Beancount starts an account part with any decimal digit, and a later
part with any character its lexer takes, so a Persian account number
`Assets:Bank:Melli:۱۲۳۴`, an Arabic-Indic `Assets:Bank:١٢`, a Devanagari
`Assets:Bank:२०२६`, a full-width `Assets:Bank:１２` or `Assets:Qa:Wallet:€x`
loads clean in `bean-check`, `bea check` and Fava. rustledger 0.24.0 ended the
account before such a part and acted on the parent with no error, so the parse
refused each such line (w31-routine/212). Since 0.25 the engine reads every
part as written, and the service reads these ledgers as stock does: clean, with
each account in the journal, balances and BQL (w6/m14). Stock still refuses a
first part that starts with a lowercase, caseless or titlecase letter
(`Assets:épargne`, `Expenses:食物`); the engine refuses only the lowercase one
([below](#validation-an-account-name-stock-refuses)).

The structured writers (`addLedgerEntries`, `entry-tokens.ts`, and backend-v2's,
the dashboard's and the app's account fields) keep a narrower rule for an
account they open: a part starts with a letter they read (`Lu`, `Lt`, `Lo`) or
`0-9`. In every other field `addLedgerEntries`, and backend-v2's receipt and
bank tools, take what the engine reads, since a file may already open such an
account: another script's digit at the start of any part (`Assets:Bank:۱۲۳۴`,
w23-routine/581) and any non-ASCII character at the start of a later one
(`Assets:Bank:épargne`, `Assets:Qa:Wallet:€x`, w23-routine/583). Spaces, and
control, format and private-use characters other than ZWNJ and ZWJ, stay
refused anywhere in a name. `yarn verify:rustledger`
(`verifyUnreadableAccountParts`, `verifyUnopenedAccounts`) fails if an engine
bump cuts such an account again.

## Validation: a futures currency with a digit after its slash

Stock Beancount lets a currency start with `/` for futures and options
symbols: its lexer reads `/`, then any of `A-Z0-9'._-` up to a capital, then
optionally more ending in a capital or a digit. So `/6E` (Euro FX), `/6J` and
`/6JZ26`, as thinkorswim writes the CME currency futures, load clean in
`bean-check`, `bea check` and Fava. rustledger 0.24.0 read such a currency only
with a capital right after the slash, and read `/6E` as `/`, `6` and `E` with
no error, so the parse refused each such line (w31-routine/250). Since 0.25
(upstream 8013f043b9) the engine reads it as written, and so do the check,
BQL, write previews and the entry writer (`entry-tokens.ts`), as stock does
(w6/m14). A `/` stock reads as a division (`10/6 USD`, `10 / 6 USD`) stays one.
`yarn verify:rustledger` (`scripts/futures-currencies.ts`) pins stock's
answers on the live engine.

## Validation: an account name stock refuses

Stock Beancount's lexer reads an account with any non-ASCII character, and
its grammar then checks each account it read against `valid_account_regexp`,
a prefix match of `(<roots>)(:[\p{Lu}\p{Nd}][\p{L}\p{Nd}-]*)+`. The root must
be one the file's `name_*` options name, and the first part after it must start
with an uppercase letter or a digit; later parts go unchecked. So a first part
that starts with a caseless letter, as Chinese, Japanese, Korean, Hebrew,
Arabic, Thai and Devanagari words do, or a titlecase one (`Expenses:食物`,
`Expenses:식비`, `Expenses:אוכל`, `Expenses:ǅx`), and an account under a root
no option names (`Foo:Bar`), is `Invalid account name: Expenses:食物` in
`bean-check`, `bea check` and Fava on every line that writes it, though stock
keeps the entries. `Expenses:Food:食物`, `Expenses:Ölkosten`, `Expenses:Еда`
and `Expenses:1食物` load clean. The pinned engine also starts a first
part at a titlecase or caseless letter (upstream keeps that on purpose,
rustledger#2908), and reports an account under an unknown root itself (`E1005`).

The root options go the same way. Stock refuses a `name_*` value that is not a
capital followed by letters, digits or hyphens (`option "name_expenses" "支出"`,
`"ǅx"`, `"expenses"`), and a leaf option value (`account_current_earnings`)
unless each of its parts starts with an uppercase letter or a digit. The
reports and `getLedgerOptions` refuse the same values and keep the name before.
The engine refuses most of them too, with an error of its own (`E7008` for a
root, `E7002` for a leaf), but takes one that starts with a caseless or
titlecase letter: it reads and queries `支出:Food` without an error, while the
reports leave it out. So the parse adds that error at the option's line, for
each such option of the entry file that the reports read
(`refusedAccountOptions`, `stock-account-names.ts`, w23-routine/565):
`Invalid account type name: '支出' must start with a capital letter, so the
reports keep the previous name and leave its accounts out`. A value the engine
reports itself is not reported again. In an included file neither applies
the option, and the engine warns that it is ignored (`E7009`). The option lines
come from the scan the parse makes of the entry file for its plugins, so no
ledger is read again for this. `scripts/kept-behaviour.ts` holds it.

The check adds nothing to the engine here. So `Expenses:食物` loads without an
error once it is open, and is reported like an unopened `Expenses:Food` where
it is not; the engine's `E1005` stands on every line that names an account
under a root the entry point does not name, wherever the `name_*` option is.

The forms and tools open no account stock refuses, but take one a file opened
(w31-routine/252, w23-routine/581):

- An `open` in `addLedgerEntries` is refused up front, with the rule in the
  message, and so is a batch that opens the account and posts to it
  (`entry-tokens.ts` asks `stockAccountProblem`: a root `is_valid_root` takes,
  and a first part that starts with an uppercase letter or a digit).
  backend-v2's ledger setup, the new name of its `renameAccount`, and the
  dashboard's and app's Open Account refuse it too.
- For every other account `addLedgerEntries` names, and those of backend-v2's
  receipt and bank tools, the first part may also start with a caseless or
  titlecase letter. Where the account is not open, the projected check refuses
  the write, as for any other account. It reads no budget account, so
  backend-v2 refuses a budget on an account that is not open, whatever its
  name.

`renameAccount` takes such a name as `from`, which is how a ledger gets rid of
it. `scripts/kept-behaviour.ts` (`verifyUnopenedAccounts`) holds what the
engine says of such an account, open or not.

## Validation: a number written with two signs

Stock Beancount reads a sign as a unary operator over any number expression,
so signs stack and may stand apart from their number: `--5.00 USD` and
`- -5.00 USD` are 5.00, `-+5 USD` is -5, `5 - --2 USD` is 3 and `5 * - 2 USD`
is -10, all clean. An importer that negates a cell already written `-42.10`
writes exactly this for a refund. 0.24 refused a second sign at
the start of an amount or after an operator, and a sign set apart from its
number after an operator, then kept the posting anyway, with only the sign
nearest the number or with the number before the operator. The refund counted
as a 42.10 charge and its transaction read unbalanced by twice that (w31-routine/227).
Since 0.25 the engine reads the signs as stock does, and is handed them as
written (w6/m14). `yarn verify:rustledger` (`scripts/stacked-signs.ts`) pins
stock's answers.

## Validation: a date written with an extra zero

Stock Beancount's lexer reads a date as `[0-9]{4,}[\-/][0-9]+[\-/][0-9]+` and
converts each part with `int()`, so `2026-01-005`, `2026-001-05` and
`02026-01-05` are 2026-01-05 and load clean in `bean-check`, `bea check` and
Fava. 0.24 read a four-digit year and a month and day of one or
two digits only. It refused such a directive with `parse error: unexpected
input`, so a transaction left every balance and an `open` left its account
never opened; a cost date lost its transaction, and a metadata or `custom`
value read as the number 5 (w31-routine/258). Since 0.25 the engine reads them
as stock does, and is handed them as written (w6/m14).

`SOURCE_DATE` and `sourceDateOf` (`source-date.ts`) read stock's pattern, so
such an entry has a source slice and is read, edited and deleted by its hash
like a dash-dated one; an edit that keeps the spelling is told the `YYYY-MM-DD`
rewrite (w31-routine/110). A date that is no calendar day (`2026-13-05`,
`2026-02-30`) as a metadata, `custom` or cost value drops its directive with an
error, as in stock (w31-routine/259). `yarn verify:rustledger`
(`scripts/stock-dates.ts`) pins stock's answers.

## Validation: a division keeps the places stock gives it

Stock Beancount evaluates a number expression with Python's `Decimal`. An
exact quotient keeps the ideal exponent, the dividend's minus the divisor's,
or the fewest places that hold it where that is too few: `5 / 2` is `2.5`,
`1.5 / 2` is `0.75` and `0.5 / 0.25` is `2`. An inexact one is rounded half-even
to 28 significant digits: `10 / 3` is `3.333333333333333333333333333`.
Tolerance is inferred from the places a number carries, so they are part of the
value: `5 / 2 USD` balances `-2.54 USD` inside the ±0.05 that `2.5` gives, and
three `10 / 3 USD` do not balance `-10 USD`. Since 0.25 the engine divides so
too (w31-routine/228, w6/m14).

It still differs inside a longer expression: a quotient in a sum keeps 29 digits
(`6.0 + 0.25 / 3`), and a product keeps trailing zeros (`100/0.25 * 3.333` is
`1333.200`, where stock has `1333.2`). `yarn verify:rustledger`
(`scripts/stock-quotients.ts`) pins the quotients.

## Validation: a `custom` value written as an expression

Stock Beancount's grammar takes a number expression wherever a `custom` value
holds a number, as it does in an amount, so `custom "budget"
Expenses:Food:Coffee "monthly" 40 + 10 USD` is the one amount `50 USD`,
`(300) USD` is `300 USD`, `7 -5 USD` is `2 USD` and `(2 + 3)` is `5`, all
clean in `bean-check`, `bea` and Fava. 0.24's `custom` values
took a number with at most a sign. It read `40 + 10 USD` as `40` and `10 USD`
with no error, so the Budget page, which reads a budget's third value as its
amount, dropped that budget; `-(1) USD` read as `1`; and `(50) USD` was
refused with `bare currency literal is not a valid custom directive value`,
losing the directive and failing every write preview that added one
(w31-routine/267). Since 0.25 the engine evaluates them as stock does, and is
handed them as written (w6/m14). `yarn verify:rustledger`
(`scripts/custom-expressions.ts`) pins stock's values.

## Validation: a budget Fava cannot read

Stock `bean-check` reads no `custom` value, so a `custom "budget"` that Fava
1.31 refuses passed every check, and a write that added one previewed clean
(w31-routine/449). Fava lists the error and ignores the budget. The engine's
`E11001` check is a warning, which no surface shows, and its rule differs from
Fava's: it refuses `"fiscal_year"` on a ledger whose year ends 06-30, which
Fava reads, and it passes a fourth value, which Fava refuses. So
`fava-budgets.ts` ports `parse_budgets` and `_parse_budget`. Its errors join the
ledger's errors after the `fiscal-year-end` option's (w31-routine/326), so
`checkLedger`, the errors reads and every write's preview list them. A write
that adds one is refused unless `allowInvalid`. A budget the ledger already has
never blocks a write. The engine's warning stays hidden.

| Code          | Construct                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Fava's message                                                                                                                                                                                                   | Source            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `FAVA_BUDGET` | a `custom "budget"` whose values are not exactly an account or string, a string and an amount, or one whose interval Fava's `get_interval` refuses. The interval is a calendar name in any case (`year`/`yearly`, `quarter`/`quarterly`, `month`/`monthly`, `week`/`weekly`, `day`/`daily`). `fiscal_year` is accepted only when the `fiscal-year-end` Fava reads is not 12-31, and `fiscal_quarter` only when that year also starts on a month's first day. Reported at the budget's line; a budget with no value is the empty tuple (Fava 1.31 fails to load that ledger) | `Failed to parse budget entry: Invalid interval for budget entry`, ``… Expected `array` of length 3, got 4``, ``… Expected `str`, got `array` - at `$[1]` ``, ``… Expected `array`, got `decimal` - at `$[2]` `` | `fava-budgets.ts` |

The engine's entries carry no line, so each budget is paired with its header by
its date and the kinds of its values. `engine-fava-budget-errors.test.ts` and
`scripts/orphaned-budget.ts` check them.

## Validation: a posting that names no lot

Stock books a posting with no cost as a position of its own, beside the lots
its account holds, and calls it valid: `-5 ACME @ 120 USD` beside
`10 ACME {100 USD}` is a short of 5, with no gain. `bea` refuses such a posting
in the entries it writes, and so do the entry writes here
(`unnamed-lots.ts`, w31-routine/797), with the code `UNNAMED_LOT`. It is not one
of the ledger's errors: no read reports it, and only the entries a write names
are judged. `POST /entries/{owner}/{repo}/bulk` judges its rows with
`checkLots`, `POST /reports/{owner}/{repo}/check` the entries that start on the
lines in `written`, and the source-slice update the entry it writes, unless the
entry had the posting already. Without those, as for a file write or a bank
import, nothing is judged. `yarn verify:rustledger` (`scripts/unnamed-lots.ts`)
sends the postings each message spells out back to the engine.

The same walk finds a lot that an entry moves without its date
(`undated-moves.ts`, w31-routine/799), with the code `UNDATED_LOT`. Stock dates
an augmentation whose cost names no date on the day of its entry, so a transfer,
a split or a return of capital restarts the holding period. The booked parse has
that day filled in, so the cost is read from its line. Which posting takes in
which lot, and which one was bought beside the move, follows `bea`'s
`lot_moves.py` in a shorter form: a posting that costs what a lot did is that
lot, then as many units as left are, then the nearest by cost. Where an income
or expense account takes the difference, the units were sold and bought back.
`scripts/undated-moves.ts` sends the postings back to the engine.

It finds a sale whose gain no posting takes as well (`untaken-gains.ts`,
w31-routine/800), with the code `UNTAKEN_GAIN`. Stock weighs a lot at its cost
whatever its price, so a cash posting with no amount is filled with the cost,
not with what the sale brought. The booked parse has the amount filled in, so
which posting states none is read from the entry's lines. What is refused is
what `bea`'s `untaken_gains.py` refuses; where `bea` writes an entry and remarks
on it, it is written here with no remark. Accounts are told apart by the words of
their names (`trade-accounts.ts`) and by what earlier trades settled with them.
`scripts/untaken-gains.ts` sends the postings back to the engine.

And it finds a lot given up by an account that does not hold it
(`unheld-lots.ts`, w31-routine/801), with the code `UNHELD_LOT`. Stock opens a
short where an account holds none of the commodity, whatever lot the cost names.
What tells such a posting from a short opened on purpose follows `bea`'s
`unheld_lots.py` in a shorter form: a lot dated before the entry, a gain booked
beside it, or units that only move. A posting at another price than its cost is
refused here also where no posting takes the gain, if another account holds a lot
at that very cost; `bea` writes that one. A later "No matching lot" in the
account names the entry that left it short. `unheld-lot-corrections.ts` finds the
account that has the lot and words the message, and `scripts/unheld-lots.ts`
sends its postings back to the engine.

A source-slice update, delete or move is also held against the entries that it
does not touch (`stranded-lots.ts`, w31-routine/803), with the same code. The walk
runs over the ledger before and after the write, and a posting that had a lot
before and has none after is an error at its own line. How the posting reads does
not matter, as its lot is known. `bea update` refuses the same of an account that
changes (`stranded_by` in `unheld_lots.py`). Two things differ: a sale that posts
to equity is judged here, and so is one whose purchase comes to stand below it on
its day, which stock books as a short that the purchase covers.
`scripts/stranded-lots.ts` does what each message says on the engine.

An entry that is added is held against them too (w31-routine/805): one with an
earlier date can take all that a later sale was to give up. `bea add` writes it
with a warning, as a transfer that is recorded late is right and the sale can name
the new account only after it. Here it is the same error, so that it needs no
field of its own on three surfaces, and `allowInvalid` records it. An entry that
takes a part of those units was refused before, by booking. Imports do not ask for
the check.

It finds a lot dated after the entry that buys it as well, with the code
`LATE_LOT` (w1/549, the hosted half of `bea`'s `late_lots`). A lot's date is
the day its units were acquired, so one later than its entry cannot happen;
booking keeps the date as typed, and a later sale then has no holding period
to count. A posting reduces, and is left alone, when what its account holds
runs the other way — a sale that selects a lot by its date, whatever that
date is — judged in the entry's order, as booking takes them. Units that the
entry moves keep the date of their lot: one that arrives with it is left alone,
and one that arrives with another late date is told it. Accounts booked `NONE`
or `AVERAGE` are left alone, as for a move. `scripts/late-lots.ts`
sends the postings back to the engine.

## Validation: a statement's balance that only a pad makes hold

Stock checks a balance at the start of its day and holds a debt as a negative
number. A statement gives the end of its last day, and prints what is owed as
positive. A `pad` makes either figure hold, and stock calls the ledger valid. The
writes that judge lots judge such a balance too (`statement-balances.ts`,
w31-routine/802): `CLOSING_DAY_BALANCE` where the day's own postings take the
account to the figure, and `UNSIGNED_BALANCE` where the figure is positive and the
liability owes. Each balance is read without what its pad puts in, and without
the pads of the slips above it. The rule is that of `misstated_balances` in
`bea`'s `adding.py`, with three differences: a positive figure on a liability
that owes another amount is refused, where `bea` writes it with a warning; income
and equity accounts are left alone; and a figure that is what an account's
holdings are worth is not looked for. Where no pad serves it, the balance fails
with stock's message, and the reason goes into the error's `hint`, which a refusal
carries in `details.hint`. `yarn verify:rustledger`
(`scripts/statement-balances.ts`) sends the balances that the messages give back
to the engine.

A source-slice update, delete or move can spoil a balance that it does not bring
(w31-routine/804): spending that is re-dated to the day of a balance with a pad
counts twice from then on. Such a balance is read before and after the write, and
is an error at its own line where the write is to blame: the balance held without
its pad before, or more of its day counts twice than before, or a card that the
books had in credit now owes. Everything else that changes above a padded balance
only changes what the pad puts in, as Beancount means it to, and is written: an
opening balance that is corrected, or an entry that is re-dated where the pad
fills a gap that the books do not explain. The pad has to go with the balance
where nothing is left for it, as stock reports an unused one, so the message says
to delete both and add the balance again.

An entry that is added is held against them by a narrower rule (w31-routine/806),
as it is mostly right, and mostly one of several that the books still miss. It is
an error where it is of the balance's day and completes it, so that the day's
postings are just what the pad puts in, or where a card comes to owe just the
figure, which the balance has as a credit. An entry above the day is left alone,
also where it shows the figure to be the closing one: the pad takes it up, and may
stand for one more of the same amount, such as a monthly rent. So is a card that
comes to owe another amount, as its payment may be the next to be added, and a
balance whose gap the ledger's own next balance has too. What is left is the day
on which the pad stands for another entry of the day's very amount: nothing in the
ledger tells the two apart, and `allowInvalid` records it. Bank and receipt
imports do not ask for the check. The dashboard's CSV import does, as it sends its
rows as entries, in calls of up to 1,000 that are each written whole or not at
all.

## Validation: a posting with no amount that is rounded off

Stock fills an elided posting to the decimals of the amount with the fewest in its
currency ([Booking: an elided posting's rounding](#booking-an-elided-postings-rounding)),
and the same tolerance passes what is left over: `12.34 USD` and `2.5 USD` book
`-14.8 USD`. The booking stays as it is, and the writes that judge lots judge the
amount too (`rounded-amounts.ts`, w31-routine/809), with the code `ROUNDED_AMOUNT`.
What is compared is the engine's own booking with its own weights, so a tie that
falls the other way in stock is not one (w31-routine/660).

`bea` remarks on such a posting where the difference reaches the last decimal of
the entry's finest amount (`rounded_legs.py`). Here it is an error, so less is
told: in a money it has to change the cent. `33.333 USD` and `66.67 USD` book
`-100.00 USD`, which is what the bank takes, where `bea` names -100.003. More is
told in two cases that `bea` leaves: a product that alone has the cents (`3.25
NEW {64.3 USD}` and `2.5 USD`), and a currency that the `*` default would only cover
if the entry wrote it without decimals. What the currency's own default tolerance
covers is left alone. Of 6,500 made-up receipts, payslips, exchanges, purchases
and sales whose real amount was known, 643 were refused, and 2 of those had booked it:
a rate of four decimals missed the bank's cent where the booking hit it. `yarn
verify:rustledger` (`scripts/rounded-amounts.ts`) sends both corrections of each
message back to the engine.

## Validation: a posting priced in its own currency

Stock balances a posting by its weight and books its units. With `100.00 USD @
1.08 USD`, `@@ 108.00 USD` or `{1.08 USD}` the two differ, so 108.00 leaves the
card, 100.00 reaches the expense, and the books stop summing to zero with no error.
The writes that judge lots refuse such a posting (`self-prices.ts`, w31-routine/810)
with the code `SELF_PRICED`, as `bea` does (`self_rate_tail`). The entry is read as
it is booked, so a `{}` that takes its currency from the other postings is found
too. A weight of 1 per unit is refused as well: `implicit_prices` makes a price of
USD in USD of it.

The message gives the amount to send with no price. The other postings tell which
it is where each has its amount: a card typed at the weight, or at the units.
Where one is open it gives both. A commodity that is no money gets no amount that
the others do not bear out, as `5 ACME @ 120 ACME` is a price in the wrong currency.
An imbalance beside such a posting is its price's, so the write is refused for the
price and not as `UNBALANCED`. Dollars at a cost in dollars are no lot to the other
checks: an account that has some, as `allowInvalid` recorded them, pays in dollars
with no lot to name. Left alone are a negative price and a cost and a price in two
currencies, which stock refuses, and an entry in two currencies under the
`currency_accounts` plugin, which takes the prices off before anything is read.
`scripts/self-prices.ts` sends the corrections back to the engine.

## Validation: a price that cannot be right

Stock parses any `price` directive, and no check of it looks at the value. The
writes that judge lots refuse one below zero (`NEGATIVE_PRICE`), one of a currency
in itself (`SELF_PRICED`), and one that gives a pair another value than a price of
the same day does, in the ledger or in the call (`PRICE_CONFLICT`,
`stated-prices.ts`, w31-routine/811). With both directions of a pair on a day, the
one quoted less often is turned round and wins (`price-map.ts`), so one wrong line
beats the right one. `bea` refuses the same (`quote_refusal` and `_price`).

Only prices of one day are compared. Two in one direction agree when they are the
same number. Two in opposite directions agree when some rate, rounded to the
decimals that each is typed with, reads as both, and they are within 1 %. `bea`
asks that each turned round and rounded gives the other (`reciprocal_agrees`),
which refuses right prices: 1.1753 is 0.8508 turned round, and 0.8508 is 1.1754. Of
pairs with four decimals each it refuses 31 % for EUR and USD and 48 % for CAD and
USD. The limit of 1 % keeps out `1` beside `1.90`, which a rate can be rounded to as
well; the message then gives the price with six digits.

A price that says what another of its day says brings no conflict, though a third
may disagree, so two wrong lines can be corrected one after the other. A price that
`implicit_prices` makes has no line, and a managed feed is no file of the repository:
neither counts. The parse that the ledger's errors come from tells whether any price
of the days written may be wrong, so a year of right ones needs no second parse.
`scripts/stated-prices.ts` does what each message says on the engine.

## Writing: the order of a day's trades

Stock books one day's entries in the order of their lines, so a sale above its
purchase opens a short that the purchase covers: no error, and no gain. Brokers
list the newest trade first. `POST /entries/{owner}/{repo}/bulk` therefore
writes an entry that closes a lot below the entries of its file and day that
open it, unless the account holds the lot by then (`trading-order.ts`,
w31-routine/798), as `bea add transactions` does. Of two opposite postings of a
lot, the one with a price that is not its cost beside an income account closes
it, so a short and its cover keep their order. `entry_hashes` stays in the order
of the request, and the preview and the check see the order written. An order
that the ledger refuses more of than the one sent is not used. Text that is
appended keeps its order. `yarn verify:rustledger` (`scripts/trading-order.ts`)
books every order of a few days and compares the sales.

## Booking: `implicit_prices` on a `NONE` account

Stock's `implicit_prices` keeps an inventory of its own for each account and
walks the booked postings. A posting draws its `@` price when it has one, and
otherwise its cost, unless it reduces a position of the other sign held at the
very same cost: number, currency, date and label (`MatchResult.REDUCED`). It
draws each (date, currency, number, quote) once. Under `NONE` stock dates every
costed posting on its transaction's day, so after `2 QANONE {100.00 USD}` and a
sale `-2 QANONE {100.00 USD} @ 120.00 USD`, a buy back `2 QANONE {100.00 USD}`
reduces nothing and draws 100.00 USD. rustledger 0.24 left such postings undated
(w31-routine/260) and its own `implicit_prices` read the buy back as a reduction of the
sale, so it drew nothing. The commodities, BQL's `prices` table (which the
hosted holdings read) and the `at_value` statements valued the two units at
the sale's 120: 240 USD, where stock and `bea` read 200. A sale written at a
lot's very cost and date went the other way: stock reads it as a reduction and
draws nothing, and the engine drew its cost again (w31-routine/365).

Since 0.25 the engine dates such postings and draws stock's prices itself
(w6/m14); `scripts/none-lot-dates.ts` pins the dates.
`yarn verify:rustledger` (`scripts/none-implicit-prices.ts`) pins
the raw engine's prices, the commodities, the `prices` table and the
`at_value` balance sheet for the buy back and the sale at a lot's cost and
date, with FIFO and STRICT controls.

## Booking: an elided posting's rounding

Stock fills an elided posting with the transaction's residual and rounds it to
twice the currency's tolerance (`quantize_with_tolerance`): the currency's own
`inferred_tolerance_default`, widened by the decimals the transaction writes the
currency with and, under `infer_tolerance_from_cost`, by its costs and prices.
The `*` default is only the fallback for a currency the transaction implies no
tolerance for. The engine rounds so too: under `*:0.005`, a hotel night at
`80.00 EUR @ 1.0937 USD` books `-87.50 USD` to the bank leg left out, and
`Equity:E` against `20.057 USD` keeps `-20.057 USD` (w31-routine/199).

Two cases differ. The engine ignores `use_precise_interpolation`, under which
stock rounds with the smallest of the tolerances. And it weighs a `@@` total at
face value, where stock divides it to 28 digits first, so at a tie the cent can
fall the other way: `222.49 EUR @@ 44.235 USD` and `0.45 USD` leave a bank leg of
`-44.68 USD` here and `-44.69 USD` in stock (w31-routine/660). Write the amount
where a `balance` depends on it.

## Balance check: a `*` tolerance default

Stock reads `option "inferred_tolerance_default"` two ways. A currency's own
default (`"USD:0.01"`) is a floor: the transaction's implied tolerance is
raised to it. The `*` default is only the fallback for a currency the
transaction implies no tolerance for and that has no default of its own
(`infer_tolerances` pops it last); it never widens one the transaction implies.
rustledger 0.24 took the largest of the implied tolerance, the currency's
own default and `*`. So under `*:0.01` a one-cent typo, `25.30 USD` against
`-25.31 USD`, read clean on every surface, and under the `*:0.001` every hosted
ledger is created with, so did a dinner split `3 × 33.333 USD` against
`-100 USD`, where the typo implies ±0.005 and the split ±0.0005, and stock
and `bea check` refuse both (w31-routine/229).

Since 0.25 the engine reads `*` as stock does (w6/m14). A currency the
transaction writes only in whole numbers or as a price keeps the `*` fallback (`12 QAS @ 33.3333 USD` against `-400 USD` stays
clean), and a smaller default of the currency's own stays its tolerance
(`USD:0.001` beside `*:0.01` refuses `10 EUR @ 1.0005 USD` against `-10 USD`),
both as in stock. `yarn verify:rustledger` (`scripts/wildcard-tolerance.ts`)
pins stock's answers on the raw engine, the parse and a write preview.

## Balance check: a cost's share under `infer_tolerance_from_cost`

Under `option "infer_tolerance_from_cost" "TRUE"`, stock widens a cost's
currency by the units' half-unit × the per-unit cost, capped at 0.5 per
posting (`MAXIMUM_TOLERANCE`), and sums the legs. rustledger 0.24 did not
cap a cost, so a buy `10.7 QAX {101 USD}` paid `-1081.3 USD` widened USD by
`0.05 × 101 = 5.05` and read clean, as did the same buy at `{{1080.7 USD}}`
and a sale at cost off by as much, where stock and `bea check` refuse each
`Transaction does not balance: (-0.6 USD)` (w31-routine/230).

Since 0.25 the engine caps a cost's share itself (w6/m14). A cost and a price
on one posting widen by 0.5 each, so `10.7 QAX {101 USD} @ 110 USD` against
`-1081.3 USD` stays clean, as in stock.

## Booking: a total price on a sale split across lots

Stock's parser turns a `@@` total price into a per-unit one before anything is
booked: it divides the total by the posting's `|units|` in Python's `Decimal`
context. When booking then splits a sale over several lots, every lot's
posting keeps that one per-unit price. rustledger 0.24 split first and
divided the total by each lot's own units, so `-4 QARXT {} @@ 60 USD` across
two 2-unit lots read `@ 30 USD` on both legs where stock reads `@ 15 USD`,
and a 3 + 1 split of `@@ 70 USD` read `23.33… USD` and `70 USD` where stock
reads `17.5 USD` on both. A reduction weighs at cost, so the balances and the
check stayed right, but every reading of the price did not: the journal and
BQL's `price` read 30, backend-v2's capital gains took 2 × 30 per lot and
reported a 76 USD gain for a sale the ledger books at 16, `sellgains` refused
the correct sale (`(120 USD) vs. (60 USD)`), and `implicit_prices` drew a
30 USD price, so `value()` and `getprice()` valued the units still held at
twice what stock does (w31-routine/206).

Since 0.25 the engine divides the total before it splits, as stock does
(w6/m14). `yarn verify:rustledger`
(`scripts/split-total-prices.ts`) pins stock's answers on the raw engine, the
parse, the journal and BQL.

## Journal: the per-unit figure of a total

Stock divides a `@@` total price by the posting's `|units|`, and a `{{…}}` total
cost when it books it, to 28 significant digits. The engine does too, so
`6 AAA {{10.00 USD}}` costs `1.666666666666666666666666667` a unit in the
journal, Entry Context, the commodities and BQL, as in stock and Fava
(w31-routine/265). It holds at most 28 decimal places, so a quotient below 0.1
keeps fewer digits: `3 EUR @@ 0.10 USD` is priced
`0.0333333333333333333333333333`, one digit short of stock's.

## Booking: same-day entries in two files

Stock sorts a day's entries by type and then by line number alone, with no file
name in the key (`entry_sortkey`), and books them in that order. The engine
sorts and books inside `Ledger.fromFiles`, in load order: the entry point's
entries first, then each included file's, depth first. So for one day's entries
in two files:

- A FIFO or LIFO sale (written `{}`) takes same-day lots in include order. With
  `lots.bean` (included from `main.bean`) buying `5 QAVTI {200 USD}` on line 1
  and `main.bean` buying `5 QAVTI {100 USD}` on line 4, stock's sale takes the
  200 USD lot and the service's the 100 USD one (w31-routine/176).
- A pad is drawn from the pad the engine loads last, and fills for the balance
  it loads first (w31-routine/331, w31-routine/375). An error about a second
  `commodity`, `open` or `balance` sits on the copy loaded later
  (w31-routine/374).
- The journal, the register and the reports list the day by line number, as
  stock does (`placeEntries` in `entry-positions.ts`), and take the day's last
  quote of a pair by line. BQL over a ledger queried as written lists it in load
  order, so its rows, the running `balance`, `first()`, `last()`, a tie under
  `ORDER BY date`, and `getprice()` of a day with two quotes (so backend-v2's
  holdings, which read `#prices`) can differ from the journal's
  (w31-routine/318, w31-routine/177). Add `lineno` to the `ORDER BY` to read a
  day by line.

One file always agrees with stock.

A trade the engine refuses for that order is another matter. A sale in
`main.bean` is booked before that day's purchase in an included file, so the
sale, or the purchase, was refused in a ledger stock reads without an error
(w23-routine/537). When a transaction the engine refuses posts lots to an
account that two files post lots to on that day, the ledger is booked a second
time with every such day by line (`line-order-booking.ts`). The transactions of
those days are written, by line and each inside the `pushtag` and `pushmeta`
open at its place, in one more included file, and are blank where they were,
so every other line keeps its place; errors are put back on the lines as
written. The entries, their IDs, the padding and the errors then all come from
that run, and BQL reads the entries as for any ledger with a refusal.

The second booking is read only when it refuses fewer transactions, or as many
with the first of them on a later day: a sale of more than is left, refused now
that the earlier trades count. Otherwise the first one stays, with its errors:
a sale of more than is held keeps its line and its words. A FIFO or LIFO sale in
a ledger read from the second booking takes its lots by line on those days, as
in stock. Of two trades on the same line number of two files, the one loaded
first is booked first, where stock keeps the order in which it reads the files
(breadth first, a glob's matches as the file system lists them), so such a pair
can still be refused.

A ledger without such a refusal pays nothing for this. On 37,000 transactions, a
ledger that needs the second booking parses in about 1.0 s instead of 0.45 s,
whether one day or 2,000 are booked by line. `scripts/kept-behaviour.ts` pins
stock's holdings for such trades and the lot a FIFO sale takes.

## Parsing: a `custom` directive's string values

Stock Beancount's lexer reads a string's escapes wherever the string is:
`\n`, `\t`, `\r`, `\f` and `\b` are their control characters and any other
escaped character is itself, so `custom "reminder" "say \"hi\"" "C:\\tmp"`
holds `say "hi"` and `C:\tmp` in `bean-check`, `bea` and Fava. The pinned
engine reads the escapes of a narration, a payee, a note, an event, a query,
metadata and the custom type, but hands a custom directive's string values
over as written between the quotes. The journal (MCP, REST and GraphQL) read
`say \"hi\"` and `C:\\tmp`, a `fava-option` pattern `^Assets:\\d+$` matched a
backslash, and every render of the entry escaped it again (w31-routine/262).

So `withCustomStringsRead` (`custom-strings.ts`) reads each custom `string`
value's escapes as stock does, once, straight off the engine's parse, and the
booked block parser does the same so the entry's ID still finds
its source. A value with no backslash is left as it is. `yarn
verify:rustledger` (`scripts/custom-string-escapes.ts`) pins stock's values on
the journal, the Entry Context, a write back and Fava's options, and fails its
raw-engine check once the engine reads the escapes itself, the cue to delete
the read.

## Parsing: a tag or link a transaction's header writes twice

Stock Beancount 3.2.3 holds a directive's tags and links as frozensets, so
`2026-09-05 * "Cafe" #trip #trip ^inv-1 ^inv-1` is one tag and one link in
`bean-check`, beanquery 0.2.0 (`length(tags)` is 1) and Fava 1.31. 0.24 kept a
transaction header's repeat (it merged a tags line under the header and pushed
tags as a set), so the journal and the Entry Context (MCP,
REST and GraphQL) listed `["trip","trip"]`, `length(tags)` read 2, `SELECT
DISTINCT tags` split one set into two rows, and the entry hashed apart from
its `#trip` twin (w31-routine/417).

Since 0.25 the engine reads the set, and is handed the header as written
(w6/m14). A typed write (`addLedgerEntries`, REST `POST …/entries`, GraphQL
`bulkEntries`) writes each tag and link once, as Fava's printer writes
`sorted(set)`.

## Parsing: a file's leading byte-order mark

Stock Beancount 3.2.3 reads a file's bytes as written. A file that starts with
a UTF-8 byte-order mark (`EF BB BF`, as Windows Notepad and some exports save
it) reports `Invalid token: '\uFEFF;'` at line 1 in `bean-check`, and a
first-line `option`, `pushtag` or dated entry is lost. The service reads a
committed file with `TextDecoder`, which drops a leading mark, so the hosted
ledger reads such a file clean: `checkLedger`, REST `errors`, GraphQL
`getLedgerErrors` and every report. That difference is kept on purpose. The
entry-source writes (w21/368) and backend-v2's line scanners (w31-routine/100) build
on it, and a write keeps the mark in the bytes it commits.

A write's projection reads the bytes it would commit the same way
(`decodeProjectedText`, `gitea-file-content.ts`). That covers the check behind
every dry run and bean-check-gated write (`checkProjectedErrors`, and the
entry IDs and source files a write projects), the guided-setup check
(`checkLedgerFiles`) and the directive limit. It used to keep the mark, so
every append, entry add, rename or file edit that kept it previewed `Invalid
token` on a line the write did not touch and was refused, though the ledger
read the file clean (w31-routine/400). `yarn verify:rustledger`
(`scripts/byte-order-mark.ts`) pins a clean preview for a first-line comment,
option, pushtag and dated entry, in `main.bean` and in an included file.

## Includes: glob patterns

Beancount expands an `include` with Python's
`glob.glob(pattern, recursive=True)`: `*`, `?` and `[…]` match inside one path
part, no wildcard matches a name's leading dot, and only a `**` that is a whole
path part spans folders (`txns/**.bean` reads as `txns/*.bean`). The pinned
engine expands an include itself, and its `*` and `?` match `/`:
`include "txns/*.bean"` also loaded every `.bean` file in the folders under
`txns/`, so an archived or draft file counted in every balance, and a
subfolder with an include of its own read `Duplicate filename parsed`. It
refused a `**` inside a path part (`recursive wildcards must form a single path
component`) and loaded none of the files (w21/657, w31-routine/247).

The service reads a glob as Python does (`globToRegExp`, which also decides
`source-files` and which non-`.bean` files are fetched), and `openLedger`
hands the engine each glob include of a loaded file as an include of a list
file that names the files the glob reaches (`glob-includes.ts`), so what loads
is what `source-files` lists. A pattern that reaches nothing still reads
`include pattern "…" does not match any files` (stock: `File glob "…" does
not match any files`) at its line. One that reaches its own file, or another
that includes it, is a cycle, reported at its line too. A pattern from the root (`/txns/*.bean`)
reads from the ledger's root, as a path from the root does.
`scripts/kept-behaviour.ts` checks that a pattern stays in its folder. The
rewrite can go once the engine's `*` stops matching `/`.

## Errors: the file and line they name

An error names a file of the ledger and a line in it, or no file: the apps open
that line. The engine gives some errors no place or a wrong one, and
`withErrorPlaces` (`error-places.ts`) finds it in the sources, which it reads
again only for a ledger with such an error (w23-routine/539):

- `Duplicate filename parsed: "…"`, for a file included again: on the later
  include in the order the files load, by name or by pattern. The engine says
  line 1 of the repeated file.
- `Plugin not found: "…"` and `Plugin "…" is not one Beancount.io can run`: on
  the `plugin` line. The engine gives no place, and for the second advises
  installing its own program, which nobody can do here.
- `check_closing`'s `Balance failed for …`: on the posting marked `closing:`.
  The engine names a file `<check_closing>`. Its error has no date, so where
  only some of the marked postings of one account and currency fail, it has no
  file.

Any other file the ledger does not have is left out. `yarn verify:rustledger`
(`scripts/kept-behaviour.ts`) checks each on the live engine.

## Includes: nesting depth

Stock Beancount sets no limit on how deep includes nest: 3.2.3 loads a chain
of 4,096 files, each including the next, as many as the service reads. The
pinned engine loads an include by recursing into the file it names, and a
chain deep enough runs it out of stack. In a worker, where the service runs
it, rustledger 0.24.0 traps (`RuntimeError: memory access out of bounds`) on
a chain 1,671 deep; on the main thread it throws `Maximum call stack size
exceeded` from 1,525, and 0.25.0 traps from 1,324 on either. The depth alone
decides it: the files' size, names, folders and directives do not move it.
Every read and check of such a ledger answered 500 `RustLedger worker
failed`, which MCP, REST and GraphQL answer as `SERVICE_UNAVAILABLE`, "a
dependency is down, retry", and each one forced the worker's instance to be
replaced (w31-routine/462).

The service refuses a ledger with a file more than 500 includes below its
entry point (`MAX_INCLUDE_DEPTH`, `include-depth.ts`) before the engine runs:
on the request thread, before a worker is taken, in each call that hands the
engine a ledger's files (a parse, a BQL query, a directive count, an entry
lookup), so every read of a committed ledger and every write's preview is
refused alike. It is a 400 naming the include that crosses the limit,
which backend-v2 answers as `BAD_USER_INPUT` on MCP, REST and GraphQL
(`include-depth-refusal-parity.test.ts` there):

```text
Includes nest too deep: include "f500.txt" at c/f499.txt:4 opens c/f500.txt 501 levels below main.bean, past the limit of 500. Include the deeper files from a file nearer main.bean.
```

The depth counted is the one the engine loads a file at: it walks the
includes depth first, each file's in the order it writes them, and enters a
file once, where it first reaches it, so a file included twice counts at the
first path, not the shortest. A glob's files sit one level below it, entered
in sorted order. The engine reaches them through the list file the service
hands it (previous section), one level more, so a ledger at the limit is
handed over at most 1,000 levels deep, under every trap above. Only a map of
more than 501 files can hold a file past the limit, so a smaller one is not
walked, and in a larger one only files that hold the word `include` are
read; 80 MB in 3,000 files walks in about 40 ms. `yarn verify:rustledger`
loads a chain at the limit and refuses one a level deeper, read and
previewed, with `.txt` and `.bean` files (`scripts/include-depth.ts`). In a
thread of its own it pins the raw engine loading a chain 1,000 deep and still
trapping on one 4,096 deep.

Not yet reported upstream; the report needs the owner's authorization. The
latest release, 0.25.0, still traps (measured 2026-12-10). The report, for
the owner to file at `rustledger/rustledger`:

> **Loading a ledger recurses once per level of `include`, so a deep chain
> of includes overflows the stack and traps the instance.** With 0.24.0,
> `Ledger.fromFiles` on a chain of files, each including the next, traps
> with `RuntimeError: memory access out of bounds` from 1,671 levels deep in
> a Node worker thread, and throws `RangeError: Maximum call stack size
exceeded` from 1,525 on the main thread; `parseMultiFile`,
> `validateMultiFile` and `queryMultiFile` trap at the same depth, give or
> take one. 0.25.0 traps from 1,324 on either thread. The depth
> alone decides it: the files' size, names, folders and content do not move
> it, and the instance is unusable after the trap. Beancount 3.2.3 loads a
> chain 4,096 deep. Loading includes from a work list of files to visit in
> `rustledger-loader` instead of recursing, or returning an error past a
> depth the caller can set, would bound it.

Once a release loads a chain 4,096 deep, `verify:rustledger` fails its
raw-engine check, the cue to delete the limit and this section.

## BQL `meta` dialects

The `meta` column reports dtype `object` on both tables at every
endpoint — valued, blank, and empty — matching stock's dict (w23-routine/170).
But the two tables serialize the same content differently: postings
serves pre-stringified `k: "v"` cells (comma-joined, engine-rendered)
while entries serves the dict, which the shell renders as `k=v`. The
split lives in the engine's cell shapes, so only the engine can unify
the serialization; parsing its undocumented string form back into
dicts would be guessing. Since 0.25 both carry `filename` and `lineno`, as
stock's dict does (w23-routine/016, w6/m14): the file name is the ledger's own
path, where stock's is absolute, and one-argument `commodity_meta()` still
carries neither. Engine unification is tracked upstream
(w23-routine/blocked/022).

Both list their keys in the order the source writes them, on every run, as
stock and the Journal (w21/778) do. rustledger 0.24's meta is a hash map, so
`SELECT date, meta FROM entries WHERE type = 'commodity'` listed GLD's
`export, name, price` in another order each time, and so did the postings
text (w5/1246). A cell carries no entry identity, so the shell
(`bql-meta-order.ts`) takes the key order from the parse, which
`orderMetaAsWritten` already put in source order: the one order every entry
and posting with the cell's keys writes, or else the order of the one whose
values the cell's match. `filename` and `lineno` lead, as in stock's dict
(w6/m14). A cell neither places, and every other object
(the `entry` column's fields), lists its keys by name. The postings text is
reordered only when it splits exactly into `key: value` pieces (a quoted
value's `, ` does not split); anything else is left as the engine wrote it.
One-argument `commodity_meta(currency)` (and its `currency_meta` spelling)
reads the same text, in a column named for its call or its alias, and is
reordered the same way, as stock lists the commodity's meta dict
(w31-routine/435); the two-argument form reads one value and is left alone.
The parse is read only for a result with such a cell. Upstream keeps
metadata in insertion order since rustledger#2835, but its system tables
still sort it (rustledger#3232); `yarn verify:rustledger` fails its raw-engine
check once the pinned engine lists the keys as written, the cue to delete the
ordering and this paragraph.

## Filter: nesting depth

A journal or report `filter` may hold at most 100 levels open at once
(`MAX_FILTER_DEPTH`, `directive-filter.ts`). Each `(`, `any(`, `all(` and `-`
opens a level until its term is read, so `((a))` and `--a` nest two deep,
`-(-a)` three, and `-a -b` one. Past that the filter is refused, on the
request thread before a worker is taken, with `Unexpected token ( in filter —
the filter nests more than 100 levels deep…` (naming `-`, `any(` or `all(`
where that opened the extra level), a 400 that every surface answers as
`BAD_USER_INPUT`. The recursive-descent parser and the predicate it builds
recursed once per level and overflowed the stack at a few thousand
(`(`×3,000, `(-`×3,000, `-`×8,000), and the `RangeError` reached backend-v2
as a 500, which MCP, REST and GraphQL answered as `SERVICE_UNAVAILABLE`, "a
dependency is down, retry" (w31-routine/380). A run of terms joined by `,` or side by
side is one level and is checked in a loop: it used to nest one closure per
term and overflowed at 10,000 terms.

Fava 1.31's parser stops with a `RecursionError` near 246 parentheses, 197
`(-` pairs or 985 signs, so between 101 levels and that, it answers a filter
this service refuses.

## Getting started

Requires the Node.js versions in `package.json` (`engines`) and a running Gitea
instance. See `.env.example` for the expected environment variables.

TypeScript stays on 6.0.x: TypeScript 7 is outside the current ts-jest and
typescript-eslint supported ranges and fails Yarn 4.17's TypeScript patch.
The `ignoreDeprecations: "6.0"` setting preserves the CommonJS loader and
`baseUrl` aliases used by ts-node until that toolchain can migrate together.

```bash
yarn install
cp .env.example .env   # fill in GITEA_* / BACKEND_V2_* as needed
yarn dev                # runs on :8000
```

### Scripts

- `yarn dev` / `yarn start` - run with ts-node
- `yarn build` / `yarn dist:start` - compile then run the compiled output
- `yarn test` - unit tests (WASM-free)
- `yarn verify:rustledger` - live engine checks against the real WASM module
- `yarn compare:bql-oracle` - list the BQL queries the engine answers otherwise
  than stock beanquery (a report, not a gate)
- `yarn lint` / `yarn typecheck`. The image installs no `devDependencies`, so
  `yarn lint:deps`, part of `yarn lint`, fails when runtime code imports a
  package that `dependencies` does not name
- `yarn generate-gitea-client` - regenerate the client from
  `../idl/gitea.swagger.v1.json` using pinned generator tooling. The local config
  encodes owner/repository path segments; the thin HTTP template preserves
  `format: "raw"` streaming and rejects unexpected upstream template changes.

### Environment variables

See `.env.example`. All are optional with sensible defaults for the Docker
Compose network; the only ones typically set explicitly are `WEBHOOK_TOKEN`
and `BACKEND_V2_ADMIN_TOKEN`.

### Managed price includes

A ledger file may include a managed price feed:

```beancount
include "https://beancount.io/prices/BTC-USD"
```

The service fetches the feed, accepts only `price` directives with the
allowlisted metadata, overlays them as a read-only virtual file after the
committed files are loaded, and refreshes them on a five-minute schedule
without creating a Git commit. A load serves the prices it has and refreshes
behind the answer, so only the first load of a feed waits for it. A failed
refresh keeps the last validated revision serving. One ledger can include up to
500 feeds (`MANAGED_PRICE_MAX_FEEDS`). Ledger-authored prices for the same date and pair win.
`MANAGED_PRICE_ORIGINS` lists the origins the service may fetch from and
allows only `https://beancount.io` unless set; set it to an empty string to
disable the feature. The design is recorded in
[ADR 015](../../docs/adrs/ADR015-ledger-managed-price-includes.md).

beancount.io's own feeds need a beancount.io sign-in, which a self-hosted stack
cannot present (every target in `deploy/` and `bex.yaml` sets
`MANAGED_PRICE_GATED_HOST` empty), so each such include reports as unavailable,
with an error at its `include` line. A self-hosted stack can instead list a
feed host it runs in `MANAGED_PRICE_ORIGINS`, serving the same
`/prices/<ALIAS>` price-only format without a sign-in (`POST /prices/batch` is
used when the host has it), and include that host's
URLs, or fetch quotes locally with `bea price` and commit them as ordinary
`price` entries.

## Testing

`yarn test` runs the unit suite. It starts no worker thread: under jest the
rustledger worker pool answers each task on the calling thread, through the
handler a worker thread runs (`rustledger-worker-task.ts`), and clones tasks
and replies as `postMessage` does. `yarn verify:rustledger` runs the thread
itself.
