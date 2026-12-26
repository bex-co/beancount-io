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
`@rustledger/wasm` result (0.24.0, and 0.25.0) does not expose an expression schema, so the
ledger service infers these labels from non-null returned cells and canonical
column names. Numeric-looking or date-looking string literals can be labelled
`Decimal` or `date`, and a projection alias can change a label. Empty or
entirely null columns fall back to their output names.

A double-quoted name is the column when it names one, as written, and a
string otherwise, as stock reads it: `"number"` is the `Decimal` column and
`"NUMBER"` and `"hello"` are strings. Since 0.25 the engine reads it so too,
and the labels follow (`quotedColumn` in `bql-expression-typer.ts`, w6/m14),
where every double-quoted text was labelled `str`. The label does not see the
table: `"number"` on `#prices`, which has no such column, is a string there; it
reads `number`, so it is still labelled `str`, but over no rows `Decimal`.

The service writes such a name bare before the engine sees it
(`unquoteBqlColumns` in `bql-column-quotes.ts`, w6/025), so a quoted column
meets every guard and rewrite the bare one does: `"id"` and `"cost"` are refused,
and `GROUP BY "account"` groups `account`. It goes by the rows each SELECT reads:
a table's columns, or a subquery's outputs. Four quoted names keep their quotes:

- After a SELECT's `FROM` it is a table, and `FROM "year" = 2024` is refused, as
  in stock. `FROM ("year" = 2024)` filters.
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
column, for one), drops it as before. The oracle queries
`zero-amount-*` (fixture `zero-amounts.bean`) pin both rules against stock. One
difference stays: the engine's `neg()` of a zero writes `-0.00`, in the text
table and now in the structured cell too, where stock writes `0.00`.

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
The inventory cell of `@rustledger/wasm` 0.24.0 (`PositionValue`) carried
each lot's units and not its cost (0.25.0's carries both). So the text listed the
lots as bare units, `8 GLD, 5 GLD, 2 GLD, 2 GLD`, which read as four
duplicates. The sum is what stock prints for `units(sum(position))`, and what
Fava's query page and the structured result read. Two differences from
stock's text stay. The text shows no lot cost, and it joins currencies with
`, `, where stock lines each one up in its own padded sub-column. For each
lot's cost, select `position` per posting, which prints the lot with its
cost and date (`8 GLD {304.17 USD, 2020-01-08}`).

The 0.25.0 release notes say inventory cells list netted positions with their
cost (w31-routine/404). Once the pinned engine's cell carries a lot's cost,
print each lot with it, as stock does and as the single `position` cell
already does (w23-routine/015). `yarn verify:rustledger` then fails its "the
raw engine's inventory cell still carries no lot cost" check.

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
(w23-routine/215, option b). The one remaining oracle difference is recorded in
`scripts/bql-oracle/allowlist.json` as `inner-sum1`.

## BQL integer arguments to `substr()`, `round()` and `root()`

The engine's `substr()` positions, `round()` places and `root()` count take
an integer value only, and a whole `Decimal` is a type error there. So the
integer arithmetic above was refused where stock answers:
`substr(narration, 0, length(narration) - 3)` read `SUBSTR expects (string,
int, [int])`, and `round(number, 3 - 1)`, `root(account, 1 + 1)` and
`root(account, year(date) - 2014)` read `… second arg must be integer`
(w31-routine/641). The query path runs each such argument stock types as an
integer inside `int(…)`, which reads the same whole number
(`stock-integer-arguments.ts`): `+`, `-` and `*` over integers, `%` over a
computed one, `sum()` of integers, and `round()`, `min()`, `max()`, `first()`
and `last()` of those. A literal, a negated literal, the integer columns
(`year`, `month`, `day`, `lineno`), `length()`, `count()`, `int()` and the
date-part functions are integers to the engine and stay as written. So does
an argument stock types as a decimal (`round(number, number)`, `4 / 2`),
which both refuse, and one the scan cannot type, such as a subquery's column
or a metadata value: the engine refuses it, and the refusal now says to wrap
it in `int(…)`.

Stock's `root(x, n)` is `':'.join(x.split(':')[:n])`, so a negative count
drops that many components from the end: `root('Assets:US:BofA:Checking',
-1)` is `Assets:US:BofA`, and the count reads `''` once it reaches every
component. The engine refuses any negative count. A count written as a
literal from -1 to -32 runs as that many of the engine's own `parent()` calls
under `coalesce(…, grep('^', x))`:

```sql
-- root(x, -2)
coalesce(parent(parent(x)), grep('^', x))
```

The engine's `parent()` drops the last component of a text with a `:` in it,
as stock's split does (`A::B` gives `A:`, `:` gives `''`), and reads NULL for
a text without one, where the chain has dropped every component.
`grep('^', x)` then reads `''`, or NULL where `x` itself is NULL, as stock
does. These calls are not the `parent()` rewrite below: they run as the
engine's own, which cost no pattern on each row. A computed negative count
(`root(account, 1 - 2)`) or one past -32 is still refused, naming the literal
form and `parent()`.

Both rewrites cover every clause and subquery, run after the guards, which
read the query as written, and stay in the text the query runs again with
after a failure, so no error is a refusal stock would not give. An unaliased
column keeps its name. The oracle queries `int-arg-*` (fixture
`integer-arguments.bean`) pin the answers against stock, and allowlist the
refusals of a computed negative count and one past the limit. `yarn verify:rustledger` fails its "raw engine no longer refuses a
computed integer argument or a negative root() count" check once an engine
bump reads either, and the rewrite can go then.

## BQL `round()` places

Stock's `round(x, n)` of a decimal is Python's `round(Decimal, n)`, which
quantizes, so the result always carries `n` places: `round(12.5, 2)` reads
`12.50` and `round(6.75, 3)` reads `6.750`. The pinned engine rounds a value
with more places than `n` and keeps one with fewer as it is, so it read `12.5`
and `6.75`, and the places carried into what was computed from them:
`sum(round(number, 3)) * 2` read `38.50` where stock reads `38.500`
(w31-routine/653). The engine adds two decimals at the larger of their places,
so the query path runs each `round(x, n)` whose `x` stock types as a decimal
as `round(0.0000000000000000000000000000 + x, n)` (`stock-round-places.ts`):
the same value at 28 places, which the engine rounds to `n`. That covers every
clause a row's value is computed in, subqueries, a count of places computed
(`round(number, 3 - 1)`) or written from 1 to 28, and the column names of the
query as written.

- `x` is a decimal when it is a decimal literal, `number` or `cost_number`,
  `number()`, `decimal()`, `safediv()` or `getprice()`, `abs()`, `neg()`,
  `round()`, `sum()`, `min()`, `max()`, `first()`, `last()` or `coalesce()` of
  a decimal, or arithmetic over numbers with a decimal or a `/` in it.
- An integer stays as written, as stock rounds it to itself:
  `round(year, 2)` reads `2026`. So does a value the rewrite cannot type, such
  as a metadata value, a literal count of `0`, which already gives no places,
  one past 28, which stock refuses, and a decimal count, which both refuse.
- One difference stays: a negative value that rounds to zero keeps its sign in
  stock, so `round(-0.4)` reads `-0` and `round(-0.004, 2)` reads `-0.00`,
  where the engine reads `0` and `0.00` (allowlisted as
  `round-places-negative-zero`).

The oracle queries `round-places-*` (fixture `round-places.bean`) pin the
answers against stock, and `yarn verify:rustledger` fails its "round(x, n)"
check once the raw engine gives the places itself; then the rewrite goes.

## BQL products of a zero

Stock's arithmetic is Python's `Decimal`: a product carries the places of its
factors added up, and a remainder the larger places of its two operands, zero
or not. So `0.000 * 2` reads `0.000`, `number * 2` over a `0.00 USD` posting
`0.00`, `0.00 * 1.5` `0.000`, `number * 0` over `12.5 USD` `0.0` and
`0.000 % 2` `0.000`. The pinned engine answers a product or remainder with a
zero operand as a bare `0`, and the `0` spread into what was computed from it:
`sum(number * 2)` and `sum(round(number, 3)) * 2` of a group of zeros read
`0` where stock reads `0.00` and `0.000` (w31-routine/654). Every other product
keeps its places in the engine.

The engine adds two decimals at the larger of their places, and `x - x` is a
zero at the places of `x`. So the query path runs each chain of `*`, `/` and
`%` with a `*` or `%` in it, whose value stock types as a decimal, with a zero
at stock's places added (`stock-zero-products.ts`):

```sql
-- number * 2, 0.000 * 2, number * cost_number and number % 2
(number * 2 + (number - number))
(0.000 * 2 + 0.000)
(number * cost_number + ((number - number + 1) * (cost_number - cost_number + 1) - 1))
(number % 2 + (number - number))
```

- A product's zero is a product of ones at each factor's places, which is
  never zero, less one. A literal's places and an integer's none are counted
  from the text; any other factor is read again as `x - x`, so it costs the
  engine that factor two more times on each row.
- A `/` keeps the engine's quotient, which already gives a zero stock's
  places. A product before it gets its zero first; a product after it reads
  the quotient's places from the quotient.
- A NULL factor keeps the value NULL. The factors are typed as in "BQL
  `round()` places" above. An integer chain, which has no places, and a chain
  with a factor the rewrite cannot type (a metadata value, `CASE`, an amount,
  a subquery, a date) stay as written, and so do one in a `FROM` filter, one
  followed by `OVER`, `.` or `[`, and one with more than 28 places written.
- A chain inside `int()` or `round()`, which drop its places, stays as
  written, and so do the `GROUP BY` and `ORDER BY` keys, which are read by
  value: a key groups by value ("BQL `GROUP BY` and `DISTINCT` keys" below),
  where the engine keys a group by text a bare `0` keeps its zeros one group
  as stock does, and the engine finds the `ORDER BY` key of a group by its
  text among the `GROUP BY` keys.
- It covers `SELECT`, `WHERE`, `HAVING` and every subquery, keeps the column
  names of the query as written, and stays in the text the query runs again
  with after a failure.
- One difference stays: stock gives a zero product the sign of its operands,
  so `0.000 * -2` reads `-0.000`, `number * -1` over `0.00 USD` reads `-0.00`
  and `-5.000 % 1` reads `-0.000`, where the engine reads `0.000`, `0.00` and
  `0.000` (allowlisted as `zero-products-negative-zero`). Giving a zero its
  sign takes a comparison of each operand on every row and changes no value,
  so it is not done, as with `round()` above.

The oracle queries `zero-products-*` (fixture `zero-products.bean`) pin the
answers against stock, and `yarn verify:rustledger` fails its "product or
remainder of a zero" check once the raw engine keeps the places itself; then
the rewrite goes.

## BQL `splitcomp()` from the end

Stock's `splitcomp(x, separator, index)` is `x.split(separator)[index]`, so
`splitcomp(account, ':', -1)` is an account's last component. The engine reads
every negative index as 0 and answered the first component, the account's
root, with no error (w6/050). The query path (`stock-splitcomp.ts`) runs a
literal index from -1 to -8 at the separator `':'` as the engine's own
`leaf(parent(… x))`: `splitcomp(x, ':', -2)` runs as `leaf(parent(x))`. A text
with fewer components reads NULL, as an index past the end does, where stock
stops with an `IndexError`.

Any other index that may be negative is refused with `BAD_USER_INPUT` naming
`leaf()` and `grep('[^,]*$', x)`: another separator, a literal past -8, one
computed with `-`, and one whose sign is not known before the query runs, such
as a subquery's column or a metadata value. An index built only from numbers,
`year`, `month`, `day`, `lineno`, `length()`, `count()` and the date functions
of those names, without `-`, is never negative and runs as written.

The oracle queries `splitcomp-*` pin the answers against stock and allowlist
the refusals. `yarn verify:rustledger` fails its "raw engine no longer reads a
negative splitcomp() index as 0" check once an engine bump counts from the
end, and the rewrite and the refusal can go then.

## BQL string concatenation

Stock beanquery concatenates strings with `+` (`'a' + 'b'` → `ab`), but the
pinned engine only adds numbers and refuses str `+` str. There is no
`concat()` spelling on either side and no engine spelling to rewrite to
(`||` is a syntax error, `concat()` is unknown, `joinstr` only joins the
members of one set), so BQL here has no string-concat spelling at all:
concatenate outside the query. The refusal names the limitation
(`String concatenation with + is not supported …`, w23-routine/154) instead of the
engine's generic numeric hint. Engine support is tracked upstream
(w23-routine/blocked/022).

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
`str()` of a set reads its members (`meals`), where stock prints Python's
`frozenset({'meals'})`. A quoted column (`SELECT "narration"`) also reads the
column since 0.25, as in stock, and its refusal (w23-routine/157) is gone.

## BQL date literals that are not a day

Stock beanquery refuses a `YYYY-MM-DD` literal that names no calendar day
(`2026-06-31`, `2026-02-29`, `2026-13-01`, `0000-01-01`) in every statement
form. The pinned engine reads one as `2026 - 06 - 31`: the SELECT list
answers `1989`, a comparison fails with `cannot compare values`, and
`FROM OPEN ON` with `unexpected token 'ON'`. The query is refused before it
runs instead, naming the literal, stock's reason and the nearest real day
(`invalid date literal 2026-06-31: day is out of range for month. Write
dates as YYYY-MM-DD …, for example 2026-06-30.`, w31-routine/196). A date inside a
string is text and is not checked.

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
and bought later at 150 were worth 1500 USD, not 2000. A `price` directive wins
over a trade of its own day, so a query that values anything runs over the
source with the quote in force written again on the day of each trade, after
the entry point's last line (`traded-prices.ts`, w6/m14). No line moves.

A query over `#prices` or `#entries`, or a `PRINT FROM`, would list those
lines, so it runs without them. When it also looks a price up
(`getprice('HOOL', 'USD', date) FROM #entries`) and the answer holds a trade's
price where a quote was in force, it is refused with `BAD_USER_INPUT` naming
the postings form, `SELECT DISTINCT getprice('HOOL', 'USD') FROM #postings`
(w6/051). To tell, the query runs twice more, with a transaction of no units
on each trade's day that carries the quote in force or no price: the rows are
the same, so only a price can differ. The rest answers as stock: a plain
listing, a ledger without trades, a quote newer than the trades, a lookup of
another pair or of a day before the trade. A filter that keeps such an added
transaction and not the trade itself (`WHERE narration != 'Buy'`) can refuse
an answer that was right.

Only a line in the trade's own direction displaces its price, so a quote
written the other way (`price USD 0.9 EUR` beside `100 EUR @ 1.2 USD`) is
restated divided on that day and as written the day after, which keeps 0.9
exact from then on. On the day itself, a quote above one can still differ in
its last digits.

A commodity no `price` directive quotes in its lots' cost currency stays in
units in stock, where the engine values it at a trade. `AT value` is refused
when its answer holds a lot of one at such a cost, naming the commodity; an
account that holds none answers. `value()`, `convert()` and `getprice()`
keep the trade's price, an allowlisted difference (w1/229). So does a value
dated before the first quote. `scripts/traded-prices.ts`
(`yarn verify:rustledger`) pins stock's answers, and fails once the raw engine
values at the `price` directives, the cue to delete the module and this section.

## BQL `PRINT`

The pinned engine's `PRINT` writes a posting's account and units and a few
header fields of each other directive, and escapes no string. It dropped lot
costs, prices, metadata, posting flags, booking methods, balance tolerances,
custom values and `pad` lines, and wrote `"Cafe "Q""` for a payee with a quote
in it: on the example ledger, the printed text reloaded in stock with 212
`Transaction does not balance` errors (w31-routine/322). Plain `PRINT` is now answered
from the parse's snapshot, the stream BQL itself reads (`stock-print.ts`): the
entries stock keeps (a failed sale with no postings, a transaction stock
refuses before booking left out), one row per directive in stock's order,
written by the plaintext export's printer. A number or date the source quoted
in metadata stays quoted (w31-routine/257), and a total cost or price reads stock's
per-unit figure (w31-routine/265). On the example ledger, the 2,053 rows reload clean
and equal stock's `PRINT` entry for entry, whitespace aside.

As text (`queryShellText`: MCP `runBqlQuery`, REST `query` with
`Accept: text/plain`, GraphQL `queryShellText`), plain `PRINT` is Beancount in
the layout stock's shell writes (its `beancount` format,
`printer.print_entries`): each directive as it is, a blank line before every
transaction and commodity and wherever the directive type changes, and no
header, rule or padding (`stockPrintText`, w31-routine/418). It was the one-column
text table, which padded every directive to the longest one: on a
2,139-directive example ledger the text was 92% spaces, and `runBqlQuery`'s
cap (1,002 lines or 100 KB) showed the first 82 directives, where it now shows 331. `rowCount` stays the number of directives, and the structured result
keeps one `directive` row per directive.

Where it still differs from stock: a document's path is the ledger's own
relative path, not the absolute one stock resolves; a note or event string is
escaped, where stock writes it as it stands and its own output fails to reload;
and an elided leg keeps the engine's interpolation (see "Booking: an elided
posting's rounding"). Like stock's, the text of a ledger with a `pad` holds the
`pad` and its `P` transaction, so reloading it reports `Unused Pad entry`.

`PRINT FROM …` is the engine's own: since 0.25 it applies the filter to every
entry, not only transactions (w5/1201), and the `OPEN ON`, `CLOSE ON` and
`CLEAR` windows, and keeps what stock prints (w6/016, w6/m14), so the
refusals are gone. Its rows match stock's but for the spaces that align a
column: the engine writes `2026-01-01 open Assets:Cash USD` where stock pads
the currency to column 60. Like `SELECT`, it also answers a filter written
after the window and an unpadded window date (`CLOSE ON 2027-1-1`), which
stock refuses as syntax errors. On a ledger with a `pad` it prints
the `pad` line and its padding transaction, as stock does. As text it is laid
out as plain `PRINT` is.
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

## BQL `cost` column is refused

Stock beanquery has no `cost` column. The pinned engine has one, and on a sale
or a short opening it reads the lot's cost without its minus sign:
`-2 VTI {100.00 USD}` reads `200.00 USD`, where `cost(position)` and `weight`
read `-200.00 USD`. So `sum(cost)` added every sale to the cost basis (10710.40
USD on an account whose basis is 4559.80). The shell refuses the bare column
before the query runs (`The cost column is not supported …`, w31-routine/163) and names
`cost(position)`, which keeps the sign, and `number * cost_number` for the
signed cost number. It does not rewrite `cost` to `cost(position)`: that call
reads a posting held without cost as its units, where the column reads NULL,
so `WHERE cost IS NOT NULL` would quietly match every posting. Add
`WHERE cost_number IS NOT NULL` to keep only the postings held at cost.

An alias named `cost` still works (`-number * cost_number AS cost`), and
`GROUP BY`, `ORDER BY`, `HAVING` and `PIVOT BY` read it, as the engine does.
So do `cost(…)` calls, `BALANCES AT cost` and `JOURNAL … AT cost`, and an outer
query's `cost` read from `FROM (SELECT … AS cost …)`. `FROM payee` and the other
column folds no longer expose the column to the outer query. The refusal goes
once the engine signs the column; `yarn verify:rustledger` fails its "raw engine
still reads a reduction's and a short's cost column without its sign" check when
it does.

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

## BQL `getprice()` and `convert()` at a NULL date

A date that reads NULL on some rows is ordinary BQL: `cost_date` on every
posting held without a cost, `close_date(account)` on every account still
open. Stock beanquery answers NULL for any function given a NULL argument. The
pinned engine reads a NULL date given to `getprice(base, quote, date)` or
`convert(<amount>, currency, date)` as no date and answers the latest price,
so "the price on the purchase date" read today's rate on every cash posting,
and "the value at the account's close" converted every open account at it.
Upstream 0.25.0 keeps this on purpose, so the query path does not wait for an
engine bump (w31-routine/643):

- `getprice()`, and `convert()` of an amount or a position (`units(position)`,
  `position`, `weight`, `price`), run inside `possign(<call>, str(<date>))`:
  `str()` of a NULL is NULL, the engine's `possign()` reads NULL for a NULL
  account, and the text of a date names no account type, so every other row
  keeps its value. A row with a NULL date reads NULL, as in stock, in every
  clause and inside aggregates. That includes a pair in one currency
  (`getprice('USD', 'USD', cost_date)`), which the engine reads as `1` at any
  date.
- `possign()` refuses an inventory the engine holds in more than one currency,
  so `convert()` of anything else (`sum(position)`, `balance`, a subquery's
  column) runs as written, and once it has answered, runs again with each such
  date inside `date(coalesce(<date>, '…'))`, which the engine refuses for a NULL. A
  refusal there refuses the query with `BAD_USER_INPUT`, naming the date and
  `WHERE <date> IS NOT NULL`: filter those rows out and it answers. The engine
  evaluates every operand of `AND` and `OR`, so the filter must sit in a
  clause that runs first (the `WHERE` of an aggregate, or a subquery).

A date that cannot read NULL stays as written: a date literal, `today()`,
`date` (`entry.date`), and `min`, `max`, `first` or `last` of one; `date`
only in a query with one `SELECT` and no `AS date`. `value(position, date)`
is unchanged: the engine already refuses a NULL date there
(`VALUE: second argument evaluated to NULL`), where stock reads NULL. The BQL
oracle pins the answers (`source: w31-routine/643`), and
`yarn verify:rustledger` fails its "NULL getprice() or convert() date" check
once the raw engine answers NULL itself; then this section goes.

## BQL minus of a NULL

Stock beanquery reads `-x` as NULL on a row where `x` is NULL. Without a cost
or a price, `cost_number`, `number(price)` and the numbers computed from them
read NULL, so `SELECT -cost_number` answers NULL on each cash posting beside
the lots. The pinned engine refuses the whole query at the first such row
(`type error: negation requires numeric value`, in `HAVING` `Cannot negate
non-numeric value`), while its `neg()` reads NULL as NULL and answers every
number as its minus does: an integer stays an integer, and a zero keeps the
sign the minus gives it. So a text the engine refuses for a minus runs again
with each unary minus of a name, a call or a parenthesized expression as
`neg(…)`, in every clause, with the other rewrites kept and the column names
of the query as written (`stock-null-negation.ts`, w31-routine/651):

- A minus binds before `*`, `/` and `%` on both engines, so `-cost_number * 2`
  runs as `neg(cost_number) * 2` and `--x` as `neg(neg(x))`.
- Only a text the engine refuses runs again. Its minus reads an alias in
  `HAVING` (`HAVING -s > 0`), where stock refuses the alias, and `neg(s)` does
  not, so a query it answers keeps its text.
- A minus of a literal (a number, a string, NULL, TRUE, FALSE) stays as
  written, and so does one the scan cannot place (a keyword or `+` after the
  sign, a subquery, an operand followed by `.`, `[` or `(`, more than eight
  signs in a row). TRUE and FALSE stay refused, where stock reads `-1` and
  `0`.
- When the text it runs again is refused too, the query reports that refusal
  (`UPPER expects a string`), not the minus.

`neg()` also negates an amount, a position and an inventory, which stock's
minus refuses (`operator "neg(amount)" not supported`), so
`-units(position)` answers here: a superset of stock, allowlisted as
`null-negation-amount`. `sum(-cost_number)` of a group whose values are all
NULL reads `0`, as in stock (see "BQL `sum()` of NULLs"). The BQL oracle
pins the answers (`source: w31-routine/651`), and `yarn verify:rustledger`
fails its "minus of NULL" check once the raw engine reads a minus of NULL as
NULL itself; then this section goes.

## BQL `sum()` of NULLs

Stock beanquery starts a sum from its type's zero and skips NULL, so a group
whose values are all NULL sums to `0` (a number) or to an empty inventory (an
amount, a position or an inventory). The pinned engine reads NULL there, and
the NULL spread into arithmetic, `HAVING`, `ORDER BY` and `coalesce()`:
`HAVING sum(cost_number) = 0` listed none of the accounts held without a
cost, which stock lists, and `sum(cost_number) + 1` read NULL for them, not
`1`. So the query path (`stock-null-sums.ts`, w31-routine/652) runs each
`sum(x)` whose argument it reads as a number, amount, position or inventory
that can be NULL on a row as `coalesce(sum(x), sum(0))`, or for an inventory
`coalesce(sum(x), sum(convert(0.0, 'USD')))`: the engine keeps no position of
a zero amount, so that reads an empty inventory. The column names stay those
of the query as written. The rewrite covers every clause an aggregate is
computed in (`SELECT`, `HAVING`, `ORDER BY`), the default postings table,
`FROM postings`, `FROM #postings` and subqueries, whose columns read as the
expression the subquery gives them.

- The arguments that can read NULL are those built from `cost_number`,
  `cost_date`, `price`, `getprice()`, `filter_currency()` (of a position in
  another currency), or a call the rewrite cannot type, such as
  `decimal(meta('x'))`. A sum of `number`, `position`, `weight`,
  `units(position)`, `cost(position)` or a literal cannot, and stays as
  written.
- A sum stays as written, and reads NULL for such a group, when the rewrite
  cannot tell what its argument reads: a bare metadata value, `CASE`, a
  dotted name, a column of another table (`FROM #entries`), a subquery's
  aggregate, a `DISTINCT` argument, or a window `sum(…) OVER (…)`.
- The zero is a sum over the same rows, so over no rows it reads NULL as
  `sum()` does: the one row the engine answers there, where stock answers no
  row (see "BQL `only()`"), is unchanged.

The oracle queries `null-sum-*` pin the answers, and `yarn verify:rustledger`
fails its "sum() of NULLs" check once the raw engine reads the zero itself;
then this section goes.

## BQL `getprice()` with lowercase currencies

Stock's `getprice(base, quote)` upper-cases both currencies. The engine looks
them up as written, so `getprice('eur', 'usd')` read NULL, as if the ledger
held no such price (w6/050). The query path (`stock-getprice-case.ts`) writes a
literal currency in upper case and runs any other one, such as a column or a
metadata value, inside the engine's `upper()`, so every form answers as stock.
`convert(…, 'usd')` is unchanged: stock does not upper-case there, and both
leave the amount in its own currency.

The oracle queries `getprice-lowercase*` pin the answers, and
`yarn verify:rustledger` fails its "raw engine no longer reads getprice() of
lowercase currencies as NULL" check once an engine bump reads any case; then
this section goes.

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
`narration` instead, which match stock exactly. The oracle query
`description-filter` is allowlisted for this, so `yarn verify:rustledger`
fails once an engine bump joins the parts as stock does. The stripping can go
then (w31-routine/161).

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
character a member can hold, so an `ORDER BY` keeps its order. Those groups
follow the order the members were written in, so one set written in two orders
is two groups there: `joinstr(tags)` reads `work,trip` on a transaction tagged
`#work #trip` and `trip,work` on one tagged `#trip #work`. Stock joins a Python
set's order, which can split the same way. To count or total each set, see
"BQL `GROUP BY` and `DISTINCT` keys" below.

Two things still read the engine's text: a `WHERE` on the call and an
expression over it (`upper(joinstr(tags))`, `length(joinstr(tags))`).
`WHERE joinstr(other_accounts) = 'Assets:Cash,Income:Salary'` matches nothing,
because the engine compares `Assets:Cash, Income:Salary`. Test membership
instead (`WHERE 'Assets:Cash' IN other_accounts`), which agrees with stock.

The members keep the engine's order. Stock sorts `other_accounts` by name,
and the engine joins it in posting order. In a transaction whose postings are
written `Income:Salary`, `Assets:Cash`, `Assets:Bank`, the `Assets:Bank`
posting reads `Income:Salary,Assets:Cash` here and `Assets:Cash,Income:Salary`
in stock. The shell does not sort the cell: the engine groups by its own
order, so sorting would print one key twice under `GROUP BY` or `DISTINCT`.
The bare `other_accounts` column is sorted and agrees. Stock's order for
`tags` and `links` is a Python set's and not stable, so only their separator
can match.

The oracle queries `joinstr-filter` and `joinstr-member-order` are allowlisted
for these two differences, so `yarn verify:rustledger` fails once an engine
bump joins with `,` or sorts the accounts. When `joinstr-filter` fails, the
rewrite can go (w31-routine/197). The refusal of a second argument (w23-routine/186) names `,`
too.

## BQL `parent()` and `leaf()` at a root

Stock's `parent()` is the text before the last `:`. That is `''` for a
one-component name (`parent('Assets')`) and NULL for an empty one. Stock's
`leaf('')` is NULL. The pinned engine reverses both edges: `parent('Assets')`
is NULL and `leaf('')` is `''`. A real account has two or more components, so
`parent(account)` and `leaf(account)` agree with stock. A chain did not: on
`Assets:Cash`, `parent(parent(account))` is `''` in stock and was NULL here. So
`WHERE parent(parent(account)) = ''` matched nothing, the two-component
accounts grouped under NULL instead of `''`, and
`DISTINCT parent(parent(parent(account)))` gave one NULL row where stock gives
`''` and NULL (w31-routine/164).

The engine has no `CASE`, and `coalesce(parent(x), '')` would also turn
`parent('')` into `''`. But `grepn(pattern, text, n)` reads a group of the
first match, and reads NULL when nothing matches or the text is NULL. So the
query path runs each call as stock reads it (`parent-leaf-functions.ts`,
w31-routine/210):

```sql
-- parent(x)
grepn('(?s)^(.*?)(?::[^:]*|[^:]+)$', x, 1)
-- leaf(x)
leaf(grep('(?s).+', x))
```

The lazy group stops before the last `:` (`A:B:C` gives `A:B`, `A:` gives `A`),
and reads `''` when there is no `:`. An empty text matches neither branch.
`grep('(?s).+', x)` passes a text with any characters whole, and reads NULL
for an empty one. Each passes its argument once, so each call in a chain adds
a fixed length. The rewrite covers every clause, every table and every
subquery, and runs after the guards, so they read the query as written. If
the rewritten query fails, the query runs again as written, so `parent(1)`
reports PARENT and not GREPN. An unaliased call keeps its column name.
The names come from the query as written, run on an empty ledger. That also
names a `PIVOT BY` key column.

`root(account, n)` with `n` 0 or more agrees with stock with or without the
rewrite, and a negative `n` is read as stock reads it (see "BQL integer
arguments to `substr()`, `round()` and `root()`" above). The oracle
queries from w31-routine/164 and w31-routine/210 (`parent-*`, `leaf-*`) pin the answers
against stock, and every query that calls `parent()` or `leaf()` fails with
the rewrite turned off. `yarn verify:rustledger` fails its "raw engine still
reads parent('Assets') NULL" check once an engine bump reads either edge as
stock does. The rewrite can go then.

## BQL `cost_label` without a cost

Stock beanquery reads `cost_label` as `cost.label if cost else ''`: a posting
held without a cost (cash, income, expenses, a price conversion) reads `''`, a
lot without a label reads NULL, and a labelled lot reads its label. The pinned
engine reads NULL for the first two alike. So `WHERE cost_label IS NULL`, meant
to find the lots without a label, also matched every posting held without a
cost, `WHERE cost_label = ''` matched nothing, and `GROUP BY cost_label` merged
the two groups. `coalesce(cost_label, '')` cannot fix it, because it would turn
an unlabelled lot's NULL into `''` too. But `cost_currency` is NULL exactly on
the postings held without a cost, and `grep('^$', text)` reads `''` for an
empty text and NULL for any other, on both engines. So the query path runs

```sql
coalesce(cost_label, grep('^$', coalesce(cost_currency, '')))
```

in place of the column (`cost-label-column.ts`, w31-routine/209). It does this after
the guards, so they still read the query as written. The rewrite covers the
SELECT list, where an unaliased `cost_label` keeps its name, and `WHERE`,
`GROUP BY`, `ORDER BY` and `HAVING`, in every SELECT over postings. A
`FROM (SELECT …)` gets the rewrite in its inner query, and the outer query
reads the inner query's column. A `GROUP BY`, `ORDER BY` or `HAVING` in a
SELECT that names an alias `cost_label`, and every `PIVOT BY`, read the alias,
as in stock. A `FROM` filter gets the rewrite too, in `SELECT`, `BALANCES` and
`JOURNAL`: since 0.25 `FROM <predicate>` selects the postings `WHERE` would,
where 0.24 tested each transaction's first posting and read every `year` or
`month` comparison but `=` as `!=` (w6/023). `WHERE cost_number IS NULL`
selects the postings held without a cost on both engines, with or without the
rewrite.

The oracle queries `cost-label-*` (fixture `cost-label.bean`) pin the answers
against stock. `yarn verify:rustledger` fails its "raw engine still reads
cost_label NULL without a cost" check once an engine bump reads `''`. The
rewrite can go then.

## BQL `GROUP BY` and `DISTINCT` keys

Stock beanquery groups on values: `4.5` and `4.50` are one number, an amount
compares its number and currency, and a position compares its units and its
cost (number, currency, date, label). The pinned engine keys a group by text.
A number keeps the places it was written with, so a `4.5` and a `4.50` coffee
were two groups of one where stock has one group of two, and an imported
`-42.1` never met a typed `-42.10` in a `HAVING count(*) > 1` duplicate hunt.
An amount split the same way, and a position was keyed by its units alone, so
two lots of `5 QAPX` at different costs folded into one group. `DISTINCT`
split numbers the same way (it keeps lots apart), and `PIVOT BY` spread the
split groups into one column with only the first group's cell.

The engine has no function that drops trailing zeros, and `grep` over
`str(number)` compiles its pattern on every row (over a second on 100,000
postings). So the query path groups by arithmetic that reads a number's value
alone: `round(x, 0)`, then the first 18 and the next 10 places of the
fraction as integers (`stock-group-keys.ts`, w31-routine/235). On one SELECT over
postings with no subquery:

- a `GROUP BY` key that reads a number (`number`, `cost_number`,
  `abs(number)`, `neg(number)`, `possign(number, account)`, `number * 2`)
  groups by that value. An amount (`weight`, `price`, `units(position)`,
  `cost(position)`, `value(position[, …])`, `convert(position|<amount>, …)`,
  `neg(<amount>)`, `possign(<amount>, …)`) groups by its number's value
  and its currency, and `position` by its units and every part of its cost.
  An ordinal or a SELECT alias reads the item it names. The SELECT list is
  left alone, so a group shows its first row's number, as stock does. A bare
  `number` key keeps a call named `number()` so `PIVOT BY …, number` still
  finds it;
- `SELECT DISTINCT` with no `GROUP BY`, `HAVING`, `PIVOT BY` or aggregate,
  over items it can read, runs as a `GROUP BY` of every item's key. Both keep
  the first of each set of equal rows, in order. When an `ORDER BY` sorts by a
  selected amount or position, the stock sort keys are projected as hidden
  trailing SELECT columns referenced by ordinal in `ORDER BY` and stripped
  from the answer (w31-routine/497). Any other selected key is named by its
  ordinal, as `ORDER BY neg(number)` would split the group by written places
  (w6/056). When it names a key left out of the SELECT, the rows are sorted in
  a subquery first (w6/055). Amounts and positions that differ only in written
  places (`2 USD`, `2.00 USD`) are one row here, where stock's
  `DISTINCT` lists both;
- strings, dates, accounts and integers group as written, as they did. A
  set and an inventory are refused (below).

Each number a key reads adds about 0.1 s per 100,000 postings (in process,
Node 22). It runs after the guards, on the text the engine executes. A key the
engine cannot compute (an integer part past 2^63) fails the rewritten query, which
then runs as written. A `PIVOT BY` on a number column named anything but
`number`, or on a position, runs as written too. The oracle queries
`group-keys-*` (fixture `group-keys.bean`) pin the answers against stock.
`yarn verify:rustledger` fails its "raw engine still keys 4.5, 4.50 and 4.500
apart" check once an engine bump keys any of them as stock does. That part of
the rewrite can go then.

A `GROUP BY` on a set is refused (`inventory-group-by-guard.ts`, w31-routine/351). Stock
refuses a `GROUP BY` on `tags`, `links`, `other_accounts` or `accounts`
(`GROUP-BY a non-hashable type is not supported`). The engine answers it but
keys each set by the order its members were written in, while the cell prints
them sorted. So a set written `#work #trip` on one transaction and
`#trip #work` on another read as two groups with the same key, and
`HAVING count(*) > 1` dropped it. The query path refuses the column by name,
`table.` prefix, alias, ordinal and through a `FROM (SELECT …)`, before the
query runs, with stock's reason. Two forms answer: `SELECT DISTINCT tags`
lists each set once (the engine keys `DISTINCT` by the sorted members, where
stock fails on it), and `WHERE 'trip' IN tags AND 'work' IN tags`, one test per
member, counts and totals the rows that hold them. A call over the set
(`joinstr(tags)`) groups by its text and is not refused. The guard refuses
`GROUP BY balance` the same way (w23-routine/129), because the engine collapses an
inventory into one group. The oracle queries `set-group-by-*` (fixture
`set-group-by.bean`) pin the refusal and the membership form against stock.
`yarn verify:rustledger` checks that `SELECT DISTINCT tags` answers one row per
set, and fails its "raw engine no longer splits one tag set" check once an
engine bump keys a set by its members. The set refusal can go then.

A `GROUP BY` on an inventory a call computes is refused the same way
(w31-routine/359). Stock refuses any key whose value is an inventory: `units`, `cost`,
`value`, `convert` or `filter_currency` of `balance`, of `account_balance`, or
of another such call. The engine collapses `units(balance)`, `value(balance)`
and `filter_currency(balance, 'USD')` into one group (on the public example
ledger, `SELECT units(balance) AS u, count(*) WHERE account ~ 'ETrade' GROUP BY u`
read one row of 83 where `SELECT DISTINCT units(balance)` finds 74), and splits
`cost(balance)` and `convert(balance, 'USD')` into groups that print alike.
The query path refuses the call by expression, alias, ordinal and through a
`FROM (SELECT …)`, beside a scalar key too, with stock's reason, naming
`SELECT DISTINCT` and a scalar key. The same calls over a position or an
amount (`units(position)`, `cost(position)`) return an amount and still group,
and so does a scalar read of an inventory call (`only('USD', units(balance))`,
`empty(units(balance))`). `neg()`, `abs()` and `possign()` of an inventory are
left to the engine, which refuses them in any clause. The oracle queries
`inventory-group-by-*` (fixture `inventory-cost.bean`) pin the refusals and
the answering forms against stock. `yarn verify:rustledger` fails its "raw
engine no longer collapses GROUP BY units(balance)" check once an engine bump
keys an inventory by its positions. The call refusal can go then.

## BQL `GROUP BY` targets that are neither grouped nor aggregated

Stock beanquery refuses a grouped query whose target is not a key
(`all non-aggregates must be covered by GROUP-BY clause in aggregate query`),
and a target that mixes an aggregate with a column
(`mixed aggregates and non-aggregates are not allowed`). The pinned engine
answers both with each group's first row:
`SELECT account, date, count(*) GROUP BY account` printed one posting's date
per account, `SELECT year(date) AS y, month(date), count(*) GROUP BY y`
printed month `1` for every year, and `sum(number) + number` added the first
posting's number to the sum. Nothing in the answer says a row was picked.

The query path refuses such a target after the engine answers
(`group-by-coverage-guard.ts`, each SELECT on its own): a bare column no key
groups by (w23-routine/131), and any other target that reads one outside an
aggregate call (`sum`, `count`, `min`, `max`, `avg`, `first`, `last`), through
a function, an operator or beside an aggregate (w31-routine/632). The refusal
names the target as written, the columns it reads, and the explicit pick
(`first(month(date))`, or `sum(number) + first(number)` beside an aggregate),
which both engines answer. A key groups the columns it names, by name, ordinal
or alias, and the target an ordinal or alias names groups what it reads. An
alias never stands for a column inside a target, so `month(date)` beside
`account AS date` under `GROUP BY date` is refused.

Where the engine's first row is the group's own value, the target answers,
though stock refuses it: a function of a key (`length(account)` under
`GROUP BY account`), a call or parenthesized group that is itself a key
(`year(date) + 1` under `GROUP BY year(date)`), constants, and aggregates of
anything (`min(year(date))`, `length(account) + count(*)`). `ORDER BY` and
`HAVING` are not read. The oracle queries `group-by-target-*` (fixture
`main.bean`) pin the refusals and the answering forms against stock.
`yarn verify:rustledger` fails its "raw engine still reads an expression of a
non-grouped column on the group's first row" check once an engine bump
validates the targets. The guard can go then.

## BQL `ORDER BY` on amounts, positions and inventories

Stock beanquery sorts rows on Python values, a NULL first:

- an amount by its currency, then its number (`amount.sortkey`);
- a position by `Position.sortkey()`: its units currency ranked `USD`, `EUR`,
  `JPY`, `CAD`, `GBP`, `AUD`, `NZD`, `CHF` first and every other currency by
  the length of its name (so `GLD` and `VHT` rank alike), then its cost number
  (`0` without a cost), its cost currency (`''` without one), and its units
  number;
- an inventory (`sum(position)`, `balance`) by its positions sorted that way,
  compared one by one, a shorter list that agrees so far first, so an empty
  inventory (a settled account) comes first.

The pinned engine sorts an amount and a position by the number alone, so with
a `300.00 EUR` hotel and a `45.00 USD` coffee on one account,
`ORDER BY units(position) DESC LIMIT 1` read the hotel where stock reads the
coffee. It sorts an inventory by the number of its first position, in the
order the ledger added them, and a settled account by its zero position, as
`0`.

The query path orders amounts and positions as stock does
(`withStockOrderKeys` and `withStockGroupKeys` in `stock-group-keys.ts`,
w31-routine/353, w31-routine/497, w31-routine/613). On one SELECT over postings
with no subquery, `GROUP BY`, `HAVING`, `PIVOT BY` or aggregate, an `ORDER BY`
key that reads an amount (`weight`, `price`, `units(position)`,
`cost(position)`, `value(position[, …])`, `convert(position|<amount>, …)`,
`neg(<amount>)`, `possign(<amount>, …)`, an alias or an ordinal of one) runs as
`(currency(x)), (number(x))`, and a
`position` key as the parts of stock's sort key, each in the key's direction
(for a `SELECT DISTINCT` that `withStockGroupKeys` runs as a `GROUP BY`, those
sort keys are appended as hidden SELECT columns referenced by ordinal and
stripped from the answer). The parentheses matter: the engine reads a bare call
as the selected column its function is named after, so beside `currency`, or an
item `AS currency`, a bare `currency(weight)` key sorts by that column (w6/056).
A key on one currency orders as before.
Rows equal on every key keep their order on both sides. An amount beside a NULL
(`ORDER BY price` over postings without a price) fails in stock with
`AttributeError`, and answers here with the NULLs first. The parts cost about
0.03 s per 100,000 postings for an amount key and 0.2 s for a position key (in
process, Node 22).

A call a query writes itself as a sort key is read the same way, so in any
SELECT, `ORDER BY currency(weight)` beside `currency`, or `ORDER BY
length(account)` beside an item `AS length`, sorted by that column, and a
`LIMIT` kept the wrong rows. Such a key now sorts by the call, as in stock
(`call-order-keys.ts`, w6/056). It runs as the ordinal of the item that spells
the same call, else in parentheses. A `GROUP BY` key the SELECT leaves out runs
as a hidden trailing column, stripped from the answer. Two grouped shapes still
sort by the column: such a key inside a subquery, and one beside a `PIVOT BY`.
The oracle queries `call-key-*` pin the answers against stock.

Since 0.25 (#2446, #2493) the engine itself orders amounts, positions and
inventories as stock does, except that it ranks the currencies outside stock's
eight by name, not by length, and answers `MIN()` and `MAX()` of an amount
(w6/018, w6/m14). `MIN()` reads that order, as stock's does. `MAX()` of a
position, or of amounts in more than one currency, reads it too, and differs
from stock: beanquery's `max` compares with `>`, which Beancount's `Position`
and `Amount` leave to their tuple fields, units' number first, then its
currency, then the cost. So over `10 ACME {100.00 USD}` and
`5 ACME {120.00 USD}` stock's `MAX(position)` is the 10 ACME lot and the
service's the 120 USD one, and over `50 EUR`, `-600.00 USD` and `5 ACME`
stock's `MAX(units(position))` is `50 EUR` and the service's `-600.00 USD`.
The engine's is the order `ORDER BY` and `MIN()` use; 0.24 refused both.
`MAX()` of amounts in one currency matches stock. An inventory's rows order as stock's, but each cell lists its
positions by currency and cost, where stock lists them in the order its
inventory holds them (`100 CHF, 10000 JPY, 1605.00 EUR`); that cell order is
allowlisted (`order-keys-inventory`). An explicit grouped query (`GROUP BY`,
`HAVING`, `PIVOT BY` or an aggregate) keeps its keys as written: it sorts on
group keys, SELECT items and aggregates, and refuses `currency(x), number(x)`
of a group key x, as stock does. To rank a position there as stock does, select
and group by `currency(x)` and `number(x)` and order by them. A
`SELECT DISTINCT` the `GROUP BY` rewrite above runs as a `GROUP BY` carries
stock's keys as hidden columns (w31-routine/497). The oracle queries
`order-keys-*` (fixture `order-keys.bean`) pin the answers against stock. The
position keys stay while the engine ranks currencies by name.

A key need not be selected. Since 0.25 `ORDER BY` also reads a column or
aggregate the SELECT leaves out over a `FROM (SELECT …)` and in a grouped query
over a table (`SELECT account FROM #postings GROUP BY account ORDER BY
count(*) DESC`), which 0.24 refused; `yarn verify:rustledger` checks both
(`verifyHiddenOrderKeys`, w6/024).

`SELECT DISTINCT` may leave its key out too. Stock sorts the rows, keeps the
first of each set of equal ones, and then applies `LIMIT`, so
`SELECT DISTINCT payee ORDER BY date DESC` lists each payee once, at its latest
date. The engine repeats a payee once per date over the default postings, and
over a table or a subquery ranks each payee by its first row. So such a SELECT,
in a subquery too, runs as `SELECT DISTINCT * FROM (SELECT payee ORDER BY date
DESC)` (`withStockDistinctOrder` in `stock-distinct-order.ts`, w6/055), and one
the `GROUP BY` rewrite above reads sorts its values and group keys in a
subquery and groups those. The oracle queries `distinct-order-*` (fixture
`distinct-order.bean`) pin the answers against stock, and
`yarn verify:rustledger` fails its raw check once the engine sorts first. One
with a `PIVOT BY` runs as written.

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
thread, and the worker checks again each text it hands the engine, because
the stock `ORDER BY` keys above turn a `position` key into twelve. At the
limit the slowest shapes measured add about 40 ms of lookups per engine run;
past it, the refusal takes about 0.1 s at the size cap. Queries people write
sit thousands of times below it: 15 keys over a 100,000-character SELECT
list still answer. `yarn verify:rustledger` checks both sides of the limit on
the live engine (`scripts/order-by-lookups.ts`).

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

Once a release resolves keys in linear time and `verify:rustledger` shows
it, the limit can rise or go.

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
gone (w6/m14). The oracle queries `entries-accounts-*`, `other-accounts-*`,
`findfirst-*`, `entry-accounts-*` and `entry-attribute*` pin the answers
against stock. `verifyFindfirstSets` (w6/034) pins `findfirst()` over tags
and links: the first match in name order, flags and refused patterns.

## BQL `only()`

Stock's `only(currency, inventory)` is `inventory.get_currency_units(currency)`:
the sum of the inventory's units in that currency, as an amount. When the
inventory holds none of it, because the account never used the currency or
its balance in it nets to zero, that is `0 <currency>`. Only a NULL argument
reads NULL. The pinned engine, 0.25.0 included, reads NULL for any zero sum.
So a credit card paid off in July read a blank
`only('USD', units(sum(position)))`, not `0 USD`, `number(only(…))` read NULL,
not `0`, `HAVING number(only(…)) = 0` listed no settled account, and
`ORDER BY only(…)` put the settled accounts before every negative balance.

The query path fills the zero in (`stock-only.ts`, w31-routine/254):

```sql
-- only('USD', units(sum(position)))
coalesce(only('USD', units(sum(position))),
         convert(filter_currency(units(sum(position)), 'USD'), 'USD'))
```

The engine has no amount constructor, but `convert()` of an inventory is an
amount, and of an empty one `0 USD`. `filter_currency()` keeps the positions
whose units are in the currency, so the fallback sums what stock sums and keeps
their places: lots of `1.50` and `-1.50 QAPX` at two costs read `0.00 QAPX`,
as in stock. A currency read from a column (`only(currency, balance)`) runs the
fallback inside `only(<currency>, …)`, so a NULL currency still reads NULL, as
in stock (`only(cost_currency, balance)` on a cash posting). The rewrite covers
every clause, every table and every subquery, and runs after the guards. An
unaliased call keeps its column name.

A selected `only()` column shows the zero as `{"USD": "0"}` in the structured
result (REST, MCP `runBqlQueryStructured`, GraphQL `queryShell`) and as
`0 USD` in the text table, as every Amount column does (see "BQL column
types"). `convert(sum(position), 'USD')` of a settled account still reads `{}`:
the engine answers `0.00 USD`, but stock's value is an empty inventory. Three
things still read otherwise:

- An inventory argument that reads NULL reads NULL, as `convert()` of NULL does
  since 0.25 (0.24.0 read it as an empty inventory, so as `0 <currency>`).
  The engine sums only NULLs to NULL, where stock's sum is an empty inventory,
  so the query path gives such a sum its zero (see "BQL `sum()` of NULLs"):
  `only('ETH', sum(filter_currency(position, 'ETH')))` reads `0 ETH`, as in
  stock, for an account that holds no ETH. The engine's `sum()` over no rows is NULL as
  well: without a `GROUP BY`, the engine answers one row, which reads NULL on
  the default postings scope (no `FROM`, or `FROM OPEN`/`CLOSE`/`CLEAR`) and
  over an explicit `FROM` table (`FROM postings`, `FROM #postings`,
  `FROM #balances`, or a subquery — the engine evaluates literals inside an empty-group table aggregate to NULL, failing
  `convert()` with issue #902, so the query retries without the `only()`
  rewrite while keeping the other stock rewrites, w31-routine/507). Stock
  answers no row at all.
- A call with another `only()` in its arguments stays as written, and the
  inner call is rewritten. The arguments are repeated, so rewriting both would
  double the query at each level of nesting.
- `only()` of one posting's amount or position (`only('USD', position)`), which
  stock refuses, reads the units, or NULL in another currency.
  `filter_currency()` takes a position since 0.25 but not an amount, so over an
  amount the `only()` rewrite fails and the query runs again without it while
  keeping the other stock rewrites (`findfirst()`, `parent()`, `cost_label`,
  `date_part()`, `date_trunc()`, etc., w31-routine/507).

`filter_currency(position, 'ETH')` answers the posting's whole position, cost,
lot date and label included, or NULL in another currency, as stock does since
0.25 (`verifyFilterCurrency`, w6/035). A column that reads only NULL is still
labelled `Position`.

The oracle queries `only-*` (fixture `only.bean`) pin the answers against
stock: a settled balance, a currency an account never held, cancelled lots,
`number()`, `currency()`, `coalesce()`, `HAVING`, `ORDER BY`, a currency
column, a NULL currency, a subquery and a `WHERE` over one.
`yarn verify:rustledger` fails its "raw engine no longer reads only() of a zero
sum as NULL" check once an engine bump reads the zero itself. The rewrite can
go then.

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
posting (0.24.0 showed `false`). The oracle queries `between-*` (fixture
`between.bean`) pin the answers against stock. `yarn verify:rustledger` fails
its "raw engine still refuses BETWEEN over a NULL" checks once an engine bump
answers it. The rewrite can go then.

## BQL `AND` and `OR`

`AND` and `OR` stop at the side that decides them, as stock's do since 0.25
(0.24.0 ran both sides, so `WHERE entry_meta('due') IS NOT NULL AND
date_diff(date(entry_meta('due')), date) = 30` failed on every entry without a
`due`). A side that is needed still fails the query. With a NULL they read as
stock's: `NULL AND FALSE` is NULL, `FALSE AND NULL` is `false`, and `NULL OR
TRUE` is `true`. `verifyLogicalGuards` (w6/037) pins them in `SELECT`, `WHERE`,
`HAVING`, `FROM`, a subquery and the tables.

Stock refuses an unknown column or function on a skipped side too, where the
engine never reads it. So a query that answers no row, or one row of totals,
runs once more with every side evaluated, and an unknown name is refused
(`unresolved-name-guard.ts`): `WHERE account = 'none' AND nosuchcol = 1`. Two
cases still answer: a skipped name in a query that answers rows
(`WHERE TRUE OR nosuchcol = 1`), and an argument of the wrong type
(`TRUE OR lower(5) = 'a'`).

## BQL `parse_date()` with one argument

Stock reads `parse_date(text)` with `dateutil`. A one- or two-digit year goes
in the century within 50 years of today, and three short numbers read month
first unless the first one cannot be a month. The pinned engine tries a fixed
list of formats whose year takes any width. So `parse_date('12/31/25')` read
`0025-12-31`, `'4/7/26'` read `0004-07-26` (year first), `'July 2026'` read
`0026-07-20`, and `WHERE date >= parse_date('1/1/16')` kept every row, with no
error (w31-routine/327).

The query path reads these as stock does (`stock-parse-date.ts`):

- **A string literal** written `M/D/Y` or `M-D-Y` with one- or two-digit
  numbers, `Mon D YY`, `D Mon YY`, or a month and a year (`July 2026`) runs as
  stock's date: `'12/31/25'` is `2025-12-31`, `'4/7/26'` is `2026-04-07`,
  `'1/2/3'` is `2003-01-02`, `'13/12/25'` is day first (`2025-12-13`) and
  `'32/12/25'` year first (`2032-12-25`), as in stock. A month and a year takes
  today's day, clamped to the month, as stock does. A literal stock reads as
  no date (`'31/4/26'`, the 31st of April) is refused before the query runs,
  as stock refuses it.
- **Any other argument**, such as a column, a `meta()` value or a literal in
  another form, answers as before unless the engine reads it before the year 100. That value is refused with `BAD_USER_INPUT`, naming the two-argument
  form: `parse_date(meta('statement'), '%m/%d/%y')` reads `12/31/25` as stock
  does. A column value that spells such a year in full (`0025-12-31`) is
  refused too, where stock answers it.

A four-digit year reads as before in every form the engine takes
(`04/07/2026`, `2026/7/4`, `20260704`, `Jul 4 2026`, `4 July 2026`,
`2026-07-04 10:00`), and so does the two-argument form. The engine still
refuses some forms stock reads, loudly: day first with a four-digit year
(`13/01/2026`, `31-12-2025`), dotted (`2026.07.04`, `4.7.2026`), a month or
day alone (`2026-07`, `July`, `07/04`), a comma (`Jul 4, 2026`), an ordinal
(`4th July 2026`), a weekday (`Thu Jul 4 2026`), a time after any date but
an ISO one, and a space inside a numeric date (`12 / 31 / 25`) or after a
four-digit year. Write those with the two-argument form, as in
`parse_date('13/01/2026', '%d/%m/%Y')` or
`parse_date('Jul 4, 2026', '%b %d, %Y')`.

The oracle queries `parse-date-*` (fixture `parse-date.bean`) pin the answers
against stock, and allowlist the refused column and `meta()` values.
`yarn verify:rustledger` fails its "raw engine no longer reads a short year
before the year 100" check once an engine bump reads it as stock does. The
rewrite can go then.

## BQL metadata compared with a value of another type

Metadata written without quotes is typed: `check: 1234` is a number, `due:
2026-09-15` a date, `reimbursed: TRUE` a boolean, and quoted metadata
(`num: "12"`, `memo: "2026-04-01"`) is text. Stock beanquery reads every
metadata value as an untyped `object`. When a comparison meets one and a typed
operand, stock converts the metadata value with the typed side's cast before
it compares: `str()` against a string, `decimal()` against a number, `date()`
against a date. Each cast reads a value it cannot convert as NULL, so that row
drops out. The pinned engine compares the value's own type and converts
nothing. `WHERE entry_meta('check') = '1234'` read no rows, `!= '1234'` kept
the very rows it should drop, and `entry_meta('due') < '2026-10-01'` and
`entry_meta('due') ~ '2026-09'` were refused (w31-routine/372).

The query path writes stock's conversion out (`stock-meta-comparisons.ts`).
It does so when one side of `=`, `!=`, `<`, `<=`, `>`, `>=`, `~` or `!~` reads
one metadata value: `meta(key)`, `entry_meta(key)`, `any_meta(key)`,
`open_meta(account, key)`, `commodity_meta(currency, key)`, `getitem(dict,
key)`, `meta['key']`, or a subquery column that is one of these. The other side
must be a string, a number or a date: a literal, a column or a function of
that type. It applies in every clause, a `FROM` filter and `JOURNAL` included:

```sql
-- WHERE entry_meta('check') = '1234'
WHERE str(entry_meta('check')) = '1234'
-- WHERE entry_meta('num') > 10
WHERE decimal(grep('^[+-]?([0-9]{1,28}([.][0-9]*)?|[.][0-9]+)$', str(entry_meta('num')))) > 10
-- WHERE entry_meta('memo') = 2026-04-01 (DATE checks calendar YYYY-MM-DD, 0001-01-01..9999-12-31)
WHERE grep('<DATE>', str(entry_meta('memo'))) = '2026-04-01'
```

- **Against a string** the value reads as its text, as in stock: a number as
  written (`12.50`), a date as `2026-09-15`, a boolean as `TRUE`, an amount as
  `12.50 USD`.
- **Against a number** only a plain decimal numeral converts: an optional
  sign, at most 28 integer digits, no exponent. The engine's `decimal()`
  refuses text it cannot read (`'abc'`), where stock's reads NULL, so any
  other value reads NULL here and its row drops out.
- **Against a date** the comparison runs on the text, because the engine's
  `date()` refuses NULL and unreadable text, where stock's reads NULL, and the
  engine has no `CASE` to keep them from it. A valid Gregorian calendar
  `YYYY-MM-DD` value (`0001-01-01`–`9999-12-31`, respecting month lengths and
  leap years) is compared with the date's text (a literal quoted, anything else
  in `str()`), which sorts as the date does. Any other value (including
  impossible dates like `'2026-02-31'` or `'1900-02-29'`) reads NULL.

Where it still differs, stock's cast reads more than the conversion here: text
such as `12`, `1e3`, `1_000` or `NaN`, and a boolean compared with a number
(stock reads TRUE as 1), read NULL here. Text written without zero padding
(`2026-4-1`) reads NULL here against a date.

These are left as written, because stock refuses them or converts nothing in
them:

- a boolean or NULL on the other side (the engine answers `= TRUE`, which
  stock refuses as `equal(bool, bool)`);
- two metadata values (`equal(object, object)`);
- `IN`, `IS NULL`, `ANY` and `ALL`, and `~` against a number or a date;
- a metadata value inside a larger expression (`entry_meta('n') + 1 > 10`),
  which the engine answers for a number and refuses, loudly, for text;
- another side whose type the query path cannot tell from the query
  (`number * 2`, a subquery, a name an `AS` alias also uses), which stock
  converts too. Write the cast yourself there: `str(entry_meta('n'))`.

A `BETWEEN` of two literals runs as its `>=` and `<=` pair (see
[BQL `BETWEEN`](#bql-between)), so it converts too: a metadata value between
two strings answers here, where stock refuses `object BETWEEN str AND str`.
The engine's `grep()` compiles its pattern for each row that holds the key
(about 15 µs a row). A string comparison costs nothing extra.

The oracle queries `meta-compare-*` (fixture `meta-compare.bean`) pin the
answers against stock, and allowlist the boolean compared with a number and
the `BETWEEN`. `yarn verify:rustledger` fails its "raw engine now converts a
metadata value" check once an engine bump converts it itself. The rewrite can
go then.

## BQL functions the engine lacks

Stock beanquery has some functions, fields and argument counts the pinned
engine has none of, and the engine refused each one: `no function matches
"REPR"`, `DATE_PART: unknown field 'ISODOW'`, `invalid arguments for function
GETITEM: expected 2 argument(s), got 3` (w31-routine/328). The query path answers the
ones it can build from the engine's own functions, as stock does, and refuses
the others before the query runs, naming the spelling that works:

| Stock form                                                                                                                 | Here                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `date_part(f, d)` for `'isodow'` (also `'isoweekday'`), `'isoyear'`, `'epoch'`, `'decade'`, `'century'` and `'millennium'` | Answers as stock: `3`, `2025`, `1741132800`, `202`, `21` and `3` for 2025-03-05 (`stock-date-fields.ts`). |
| `date_trunc(f, d)` for `'decade'`, `'century'` and `'millennium'`                                                          | Answers as stock: `2020-01-01`, `2001-01-01` and `2001-01-01` for 2025-03-05.                             |
| `has_account('pattern')` on `#entries` and `#transactions`                                                                 | Answers as stock: since 0.25 the engine has the function there (w6/m14).                                  |
| `getitem(open_meta(account), 'key')`                                                                                       | Runs as `open_meta(account, 'key')`, which reads the same value (`stock-function-gaps.ts`).               |
| `open_meta(account)` anywhere else                                                                                         | Refused. Write `open_meta(account, 'key')` for one value.                                                 |
| `getitem(dict, key, default)`                                                                                              | Answers as stock: since 0.25 the engine takes a default (w6/m14).                                         |
| `repr(x)`                                                                                                                  | Refused. Write `str(x)`, or select the value itself.                                                      |

The fields are built from `date_part('dow', d)`, `date_add()`, `date_diff()`,
`year()` and `date()`, so they keep stock's `int` and `date` types and work in
every clause. A field matches only as stock spells it, in lower case: stock
reads `'DECADE'` as NULL and the engine refuses it, as for any field one side
does not know (w23-routine/022). On a NULL date (`cost_date` of a posting without a
cost), `decade`, `century` and `millennium` read NULL, as in stock. The other
fields and the three `date_trunc` units meet the engine's refusal of a NULL
date, as its own `date_part('year', cost_date)` does, where stock reads NULL.

The value of `getitem(open_meta(…), …)`
keeps the engine's type for a metadata value (`str`, `int`), where stock calls
every one `object`, as `open_meta(account, 'key')` already does. Stock's
`open_meta(account)` is the directive's metadata as a dict, with its
`filename` and `lineno`, and `repr()` is Python's text of a value (`'lunch'`,
`datetime.date(2025, 3, 5)`, `Decimal('10.00')`). The engine has no dict
value to return and no string concatenation to build that text.

The oracle queries `date-part-*`, `date-trunc-*`, `has-account-*`,
`getitem-*`, `open-meta-dict` and `repr-narration` (fixture
`function-gaps.bean`) pin the answers against stock and allowlist the
refusals. `yarn verify:rustledger` fails its "raw engine now answers …" check
for each form once an engine bump has it. Its rewrite or refusal can go then.
None of these is in the upstream report w23-routine/022 filed.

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
its expansion (`SUM((position))`), and the oracle allowlists that header. The
oracle queries `balances-*` pin the order against stock.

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
that order. A file it refuses all the same answers with an error that says so,
as when `amortize_over` spreads a purchase over months after a sale took the
average of all of it. A ledger queried as written pays nothing for this. One of
37,000 transactions that is written out takes about 0.35 s for the first query
and 35 ms for the next, as before; the first on `#accounts` takes as long again,
and the first on a ledger written out twice about 1.3 s.
`scripts/kept-behaviour.ts` pins the rows.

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

The `pad` line stays in that file: since 0.25 the engine pads nothing where the
padding is written, so `FROM entries` and `PRINT FROM` list the pad beside its
padding transaction (`flag = 'P'`), as stock does (w6/m14). Under
`option "plugin_processing_mode" "raw"` the engine still pads, where stock does
not, so there the line is left out and neither lists it. The BQL oracle's
`meta-literals` pair of fixtures pins the row.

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
filename`) is that item. `yarn verify:rustledger` checks both sides
(`queries-beside-diagnostics.ts`), and the answers over included files
(`verifySourceLocations`, w6/026).

On a ledger queried as written, the engine still reads the two keys as NULL,
where stock has them, in a few lookups: `entry_meta()`, `meta()` and
`any_meta()` over a named postings table (`FROM postings`, `FROM #postings`),
`open_meta(account, 'lineno')`, and the `meta` of `#transactions` and `#notes`.
A filter such as `WHERE entry_meta('filename') ~ 'x'` matches no row there.
Select from the default table, or read `filename`, `lineno`, `meta['lineno']`
or `entry.meta['lineno']`, which answer over a named postings table too.

## A padding transaction's metadata

Stock's pad plugin builds each padding transaction with a copy of its pad's
meta, and gives each of its postings the meta of the balance that drew it:
the first balance in the padding's currency on the pad's account or a child
after the pad. Fava 1.31 shows and filters both. The engine's padding has
none, so with `memo: "opening from statement"` on a pad, the journal row of
its padding read `meta: null`, a `memo:` filter found the pad but not the
padding, and BQL `entry_meta('memo')` was NULL on the padding postings
(w31-routine/350).

`mergePaddingTransactions` (`engine.ts`) gives the padding those copies where
it puts it after its pad. A pad or balance with no metadata leaves the
engine's. The meta is ordered as written before the merge, so a copy keeps
its source's key order. The journal, account journal, Entry Context, every
report's `filter` and BQL (`entry_meta`, `meta`, `any_meta`, `PRINT`) read
it, and the plaintext export writes it when it writes a padding in place of
its pad (w31-routine/213).

Checked against stock bean-query 3.2.3 and Fava 1.31's `AdvancedFilter` on
300 random ledgers of pads and balances with metadata of every kind: the
padding's metadata differed on 81. It then differed on 41, each with a
balance on a child account that fills its parent's pad, padding rustledger
0.24 did not make. Since 0.25 the engine makes it, and the padding's postings
take that child balance's meta, as stock's do (w6/m14, w31-routine/014). The
BQL oracle's `pad-meta` queries and `scripts/padding-meta.ts` pin stock's
answers.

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

Stock's grammar adds the `pushmeta` stack's metadata when it builds a
transaction, under the keys the transaction writes itself, and nowhere else.
rustledger 0.24 applies the stack last and to every directive, so an entry's
own value lost to the pushed one (w31-routine/028), and a `note`, `event`, `price`,
`balance`, `open`, `commodity`, `pad`, `custom`, `query` or `close` in the
scope carried the key too (w31-routine/370). With `pushmeta statement: "2026-08"`
around a payment, a note and an event, the journal filter
`statement:"2026-08"` listed all three where Fava 1.31 lists the payment,
and BQL `meta('statement')` read `2026-08` on the note where stock reads
NULL.

`readPushedMetaAsStock` (`pushed-meta.ts`) parses the files again with their
`pushmeta` and `popmeta` lines blanked and matches the two parses by entry
ID, which excludes metadata. A transaction keeps its pushed keys and takes
back the value of each key it writes. Any other directive keeps only what it
writes, so a pad's padding copies none of the scope either (w31-routine/350). The
second parse runs only when a file pushes a key one of its lines also
writes, or the engine gave such a key to a directive other than a
transaction. On that second kind of ledger BQL runs over the snapshot's
stream (above). The writers follow: `moveEntrySources` writes a scope's keys
onto a moved transaction only, and backend-v2's `appendLedgerText` under an
appended transaction only. `yarn verify:rustledger` pins every directive
kind against stock 3.2.3 (`verifyPushmetaOnTransactionsAlone`,
`scripts/entry-move.ts`).

## `option "plugin_processing_mode" "raw"`

Stock's loader runs three steps of its own around a ledger's plugins:
`beancount.ops.documents` before them, `beancount.ops.pad` and
`beancount.ops.balance` after. Raw mode runs only the plugins the entry
point declares, so a raw-mode ledger finds no `option "documents"` files and
checks no document file, inserts no padding and checks no balance, unless it
names a step as a plugin: `plugin "beancount.ops.pad"`. The engine accepts
the option and runs all three steps, so the parse leaves out each one the
ledger does not name (`ops-plugins.ts`, w21/656). Hosted also refused the
three names as unknown plugins, so a ledger that turned padding and balance
checks back on read two plugin errors, no padding, and no failed balance
(w31-routine/371).

| Step named in raw mode                            | What runs                                                                                                         |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| none                                              | no padding, no pad or balance errors (E2001–E2004), no document discovery, no missing root or file (E7006, E8001) |
| `beancount.ops.pad`                               | the padding and the pad errors (E2003, E2004)                                                                     |
| `beancount.ops.balance`                           | the balance verdicts (E2001, E2002), checked with no padding                                                      |
| `beancount.ops.pad`, then `beancount.ops.balance` | both, as in the default mode                                                                                      |
| `beancount.ops.balance`, then `beancount.ops.pad` | the padding, with every balance checked before it                                                                 |
| `beancount.ops.documents`                         | discovery, the missing root and the missing file                                                                  |

A balance checked before padding is checked on the source with its pads
blanked (`withoutPads`, `pad-recheck.ts`). Unknown accounts and duplicate
balances are validation, which raw mode runs. A step named with a config
runs nothing, and reports stock's error for each of its functions
(`Error applying plugin "beancount.ops.pad": pad() takes 2 positional
arguments but 3 were given`). MCP, REST and GraphQL read the same check.

Two differences remain. In the default mode stock runs a named step a
second time at its line, so `plugin "beancount.ops.pad"` adds an `Unused Pad
entry` and `plugin "beancount.ops.balance"` repeats a failure; the parse
runs each step once and reads the line clean. And a step runs where the
engine runs it, not at its place among the other plugins. `yarn
verify:rustledger` (`scripts/raw-plugin-steps.ts`) pins each declaration
against stock 3.2.3.

## A position that nets to zero: its decimal places

Stock's `Inventory` removes a position whose units net to zero, so the next
amount starts at its own decimal places: after `28.050 USD` and
`-28.050 USD`, a `-21.75 USD` lunch holds `-21.75 USD`. Python's `Decimal`
keeps the wider places of a sum, so a position kept at `0.000` passes three
places on. rustledger 0.24.0 keeps a cost-less position at zero, at the places
it had (upstream does so on purpose: #2385 removes only a lot held at cost),
and the lunch read `-21.750 USD` (w31-routine/357).

Stock's pad plugin sums the padded account in the same `Inventory`. With a
pad behind such a zero, the engine padded `71.750 USD` "for difference
71.750 USD" where stock pads `71.75 USD`, and every balance after it read
`50.000 USD` against `50.00 USD`. Stock's difference also keeps the
balance amount's places, where the engine's does not: `balance … 0.000 USD`
over `-15.13 USD` pads `15.130 USD` in stock and `15.13 USD` in the engine.
These read stock's places now:

- The padding. `withStockPaddingNumbers` (`stock-padding-numbers.ts`) sums the
  padded account and its children as stock does, in `posting_sortkey` order,
  without the transactions booking refused, and writes stock's figure into
  both legs and the narration where it equals the engine's number. A figure
  that differs stays the engine's. The journal, Entry Context, the reports,
  the plaintext export and BQL's `position` read it.
- The reports. `LotInventory` (`lot-inventory.ts`), behind the trial balance,
  balance sheet, income statement and interval totals, removes a lot that
  nets to zero, as Fava's `CounterInventory` does. They read `-21.75 USD`.
- The account journal and Entry Context's balances, which already removed
  a zero total (`journal-running-balance.ts`).
- A failed balance assertion's figure. Stock's check keeps an `Inventory`
  per account and adds the account's and then its children's, by name
  (`realization.compute_balance`); the engine also leaves a zero amount's
  places out of its sum, where stock reads `250.1` plus `0.00` as `250.10`.
  `withStockBalanceFigures` (`stock-balance-figures.ts`) sums them as stock
  does and writes stock's figure into the engine's message where the values
  agree, so `got 0.000 USD (108.400 too much)` reads `got 0 USD (108.4 too
much)`, as bean-check's `accumulated 0 USD`. The residual, the hint, the
  journal's `diff_amount` and BQL's `discrepancy` read it (w31-routine/455).
  `check_drained`'s and `check_closing`'s balances, which name no dated
  line, keep the engine's figure.

One gap remains: a BQL inventory cell (`balance`, `sum(position)`,
`BALANCES`) is the engine's arithmetic, so it still reads `-21.750 USD` and
`50.000 USD`. The value is the same; only the places differ. w31-routine/160 hides the
engine's zero positions themselves (`heldPositions`), but not the places they
pass on. No rewrite fixes it: which places stock keeps depends on where each
group's running sum crossed zero, which no query reads. `sum(number)` keeps
the wider places in stock too, so it reads alike. The BQL oracle's
`zero-scale-*` queries pin stock's answers (the inventory cells allowlisted),
and `scripts/padding-scale.ts` fails once a release drops a zero position. Not
yet reported upstream: the raw engine's cell after the sale is
`{"positions":[{"units":{"number":"0.000","currency":"USD"}}]}`, and the next
posting is added to it.

## BQL: a day's entries in two files

Stock sorts a day's entries by type and then by line number alone, with no
file name in the key (`entry_sortkey`). The engine lists them in load order:
the entry point's first, then each included file's, depth first, each file's
lines ascending. With a grocery on line 10 of `main.bean` and a refund on
line 1 of a file it includes, both on one day, BQL over the files as written
read the grocery first. Its rows, the running `balance` column, `JOURNAL`,
`first()`/`last()`, a tie under `ORDER BY date` and `LIMIT` then disagreed
with `bean-query`, and with the hosted journal and register, which read the
directives in stock's order (w21/843). An account's register could show an
overdraft that never happened (w31-routine/318).

So a ledger whose files list a day's entries of one kind out of stock's order
runs its queries over the materialized stream, which is in stock's order
(`cross-file-order.ts`). The kinds are those whose order a query shows:
transactions, balances, notes, events, documents, commodities, and one
commodity's prices, which also covers `getprice`, `value` and `convert`
(w31-routine/177) and the lots a day books (w31-routine/178). The engine lists `#accounts` by
name, and no table of its own lists a `custom` or a `query`, so opens, closes,
customs and queries do not count. Files that already load in stock's order,
which every one-file ledger does, are queried as written. Two entries on the
same line of two files keep load order, as in the journal, where stock keeps
its loader's breadth-first order.

Checking costs about 5 ms a query on a 3.7 MB ledger of 145 files and 36,288
transactions with no day in two files, and about 19 ms when every day has
entries in two files that already load in order, which needs the include walk
(in process, Node 22). A cached query on the first ledger took about 76 ms
instead of 74 ms. On a 4.0 MB ledger of 40,320 transactions with every day in
two files out of order, the first query took 2.2 s instead of 0.8 s, since it
parses the snapshot and writes its stream, and a cached query took 127 ms
instead of 81 ms: the cost a ledger with a `pad` already pays.

Two orders the stream does not change, because the engine sorts them itself:
`#prices` lists a day by base currency, and `#entries` lists a day kind by
kind (opens, commodities, balances, transactions, notes, events, prices,
customs), in one file as in two.

`verifyCrossFileDayOrder` (`scripts/cross-file-day-order.ts`) pins stock's
rows with the include written after and before the entries, with three files,
and with files already in order, and fails its "raw engine still lists a
day's transactions from two files in load order" check once an engine bump
sorts as stock does, the cue to delete the check and this section.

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
Twins on one line of two files keep load order, as above.

`verifyCrossFileTwinSources` (`scripts/cross-file-twin-sources.ts`) pins
stock's file and line for each row of twin documents, notes, events, prices,
balances, opens and transactions in both layouts, with the file each edit and
delete touches and Fava's linked file with and without
`fava.plugins.link_documents`, and fails its "raw engine still lists a day's
documents from two files in load order" check once an engine bump sorts as
stock does.

## A transaction in two currencies: posting order

Stock books a transaction one currency group at a time and lists its postings
that way (`booking_full._book`). A posting's group is its cost currency, else
its price currency, else its units currency. The groups follow the first
posting of each in written order, counting a posting whose text names its
group before one whose currency booking settles (`{}`). Inside a group the
postings keep their written order. A blank leg joins every group at its
written place, and a reduction booked against several lots keeps its lots
together. So `Assets:Usd 100.00 USD`, `Assets:Eur 50.00 EUR`, `Equity:Opening`
reads `Usd, Equity −100.00 USD, Eur, Equity −50.00 EUR` in `bean-query`, `bea`
and Fava.

The engine books the transaction whole and keeps the written order. It puts
the blank leg's first currency in its place and the others after every
written posting, and it expands a reduction's lots in place. Every reader of
its booked postings showed that order: BQL's rows, `LIMIT` and running
`balance`, `JOURNAL`, `PRINT`, the journal, Entry Context and the plaintext
export (w31-routine/324). A transaction that writes each currency's postings together,
with no blank leg, reads the same both ways. So does one in a single
currency. The example ledger's payroll, with its `IRAUSD` and `VACHR` legs
after the USD ones, is such a transaction.

The parse now lists such a transaction's postings in stock's order
(`stock-posting-order.ts`), once, after every check that matches postings to
their written lines. Every reader of the snapshot sees that order. BQL reads
the snapshot's stream when the parse moved a posting. It parses the snapshot
to see only when a loaded file's text holds a transaction stock may list in
another order (`sourceRegroupsPostings`): two groups and a blank leg, groups
written apart, or a posting whose group booking settles beside another group.
Every other ledger is queried as written. Entry IDs do not change, because
`hashEntry` hashes the postings as a sorted set.

A transaction keeps the engine's order unless each of its booked postings is
explained by a written one: a posting, the lots of a reduction, or a currency
of the blank leg. So a transaction `currency_accounts` rewrites keeps its
neutralizing legs where the engine appends them (w31-routine/313), and a transaction
the engine could not book keeps its order. A `forecast` copy of such a
transaction, made after the parse, keeps the written order.

The check reads each file once per text, which takes about 30 ms on a 3.8 MB
ledger of 38,652 postings with no such transaction (in process, Node 22). A
cached query on it took 123 ms, as before. With one such transaction, the
first query took 2.1 s instead of 0.8 s, since it parses the snapshot and
writes its stream, and a cached query took 70 ms: the cost a ledger with a
`pad` already pays.

`verifyStockPostingOrder` (`scripts/stock-posting-order.ts`) pins stock's rows
for the note's repro through the shell, `JOURNAL`, `PRINT`, the journal and
Entry Context, the controls (one currency, a FIFO sale across two lots, a
`currency_accounts` exchange), and fails its "the engine still lists a
two-currency transaction as written" check once an engine bump orders the
postings as stock does, the cue to delete the module and this section. The
BQL oracle's `posting-order` fixture holds the four shapes with stock's
answers.

## A sale that takes whole lots: its lots' units and order

Stock books each lot a sale takes whole at the lot's own units
(`booking_method.py` hands it `-match.units`, or `min(abs(lot), remaining)`
with the lot first), and lists a STRICT or STRICT_WITH_SIZE sale that takes
every matching lot in the order its inventory holds them: the order the
account took them, so a lot moved in after a later one comes after it. A
FIFO, LIFO or HIFO sale lists its lots by date, by date backwards or by cost,
highest first, ties in that order. The pinned engine books the last lot a
sale empties at what is left of the written units and lists a STRICT sale's
lots by date. So after `2 QAR16 {110 USD, 2026-09-03}` was bought and
`1 QAR16 {100 USD, 2026-09-02}` moved in, `-3.0 QAR16 {} @ 120 USD` read
`-1 {100}`, `-2.0 {110}` in BQL, `JOURNAL`, `PRINT`, the journal, Entry
Context and the capital-gains rows, where `bean-query`, `bea` and Fava read
`-2 {110}`, `-1 {100}` (w31-routine/333). No balance or gain total changed; w31-routine/231
already weighed the checks on stock's units.

The parse now writes stock's units and order into the snapshot
(`booked-lots.ts`), from the lot walk `total-rounding.ts` reads
(`stockBookedLots` in `booked-units.ts`, which notes when the account took each
lot). It runs after every check and before the posting order of w31-routine/324, which
keeps a sale's lots together. A sale's lots are reordered only when they come
from one written line, found by the same block matcher the balance check uses,
so two sales written on two lines keep their order. Every reader of the
snapshot sees the result, and BQL reads the snapshot's stream when the parse
changed a posting. It parses the snapshot to see only when a loaded file's text
may hold such a sale (`sourceMayRebookLots`): units at cost written to two
scales in one commodity, or a lot bought or moved in dated in its cost spec
other than its own day. Lots dated by their day are taken in date order, and
the engine lists lots dated alike in the order it took them, as stock does.
The example ledger, whose trades date each lot on its day, reads no such text
(about 1 ms on its 1.1 MB, kept per text).

A sale's entry ID hashes its units, and the source details that edits, deletes
and Entry Context resolve through key it by the units the engine booked. A
ledger that tracks no source IDs therefore has them seeded before its units
change, so the sale keeps the ID its text is known by and the journal shows
the new one, as for an entry a plugin rewrites. The new ID is the one Fava's
`hash_entry` gives stock's booked entry.

On 800 random ledgers (lots with mixed scales, dated and moved in, and whole,
split and partial sales under every method and the default), the snapshot, BQL
and the journal differed from stock in 124 ledgers (79 in a posting's units,
45 in the lots' order), and capital gains listed its rows in another order than
`bea report capital-gains` in 45. All but five now match, and those five
differ only in an elided leg's exponent (`-20` for stock's `-20.0`), which
this rule does not touch. On the 300 ledgers of the note's own differential,
32 orders and 45 units differed before and none do now. A ledger of 2,000
such sales parses in about 330 ms instead of 260 ms; its first query reads the
snapshot's stream (290 ms instead of 130 ms, the cost a ledger with a `pad`
already pays). `verifyStockLotOrder` (`scripts/stock-lot-order.ts`) pins
stock's rows for the repro and a FIFO sale through the shell, `JOURNAL`,
`PRINT`, the journal, Entry Context and an edit, and fails its "the engine
still lists a STRICT sale's lots by date at the written units" check once an
engine bump books them as stock does, the cue to delete the module and this
section.

## Validation: stock errors the engine does not raise

These things stock `bean-check` refuses loaded without an error in
`@rustledger/wasm` 0.24.0, so the ledger reports them at their line, in
the same error list `checkLedger`, the post-write report and the write gates
read. Since 0.25 the engine refuses many of these lines itself; on a line it
refuses and a scan covers, stock's words stand in for the engine's, in the
engine's place in line order (w6/m14). Three scans in `src/foundation/rustledger/` read the source text for them:
`stock-syntax-errors.ts` (w23-routine/240, w31-routine/120, w31-routine/121, w31-routine/148, w31-routine/154, w31-routine/157, w31-routine/240, w31-routine/242, w31-routine/243, w31-routine/244, w31-routine/248, w31-routine/255, w31-routine/259, w31-routine/266, w31-routine/269, w31-routine/270, w31-routine/274, w31-routine/285, w31-routine/286, w31-routine/287, w31-routine/289, w31-routine/290, w31-routine/291, w31-routine/294, w31-routine/297, w31-routine/299, w31-routine/301, w31-routine/305, w31-routine/321, w31-routine/337, w31-routine/344), which reads a posting's
cost and price with `posting-syntax-errors.ts`, `balance-tolerance-syntax.ts`
(w23-routine/197) and `stock-booking-methods.ts` (w31-routine/246). Seven rules read the booked stream instead: `zero-units-at-cost.ts`
(w31-routine/140), `price-at-cost.ts` (w31-routine/219), which reads the source only when it
writes a price with no number after a cost spec, `total-rounding.ts` (w31-routine/174, w31-routine/229, w31-routine/230, w31-routine/231, w31-routine/232, w31-routine/234, with `booked-units.ts`), `duplicate-balances.ts`
(w31-routine/193), which reads the source only for a day whose figures differ,
`pad-at-cost.ts` (w31-routine/194), which reads it only to place an error it found,
`cost-currency.ts` (w31-routine/198, w31-routine/245), which reads the account's holdings
before a transaction whose text leaves a cost currency unsettled, or a units
currency at a cost or a price, and
`uncosted-reductions.ts` (w31-routine/203), which reads the account's positions before
a posting at cost into an account that also writes the currency without one.
`auto-postings.ts` (w31-routine/216, w31-routine/217) reads the text of each transaction the
engine reports `E3002` on, and of each that writes a price with no number
after a cost spec (w31-routine/220). Each row names the file whose rule finds it:

| Code                               | Construct                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Stock's message                                                                                                                                                                                                                                                                                                                                                                         | Source                                                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `SYNTAX`                           | an unquoted booking method on `open` (`open Assets:Stock ABC STRICT`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `syntax error, unexpected CURRENCY`                                                                                                                                                                                                                                                                                                                                                     | `stock-syntax-errors.ts`                                                                                                                  |
| `DUPLICATE_COMMODITY`              | a second `commodity` directive for a currency, on the later one by date, then line, then stock's load order (breadth first), whatever its file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `Duplicate commodity directives for 'ZZZ'`                                                                                                                                                                                                                                                                                                                                              | `stock-syntax-errors.ts`                                                                                                                  |
| `DUPLICATE_METADATA`               | one metadata key twice on a transaction, or on a posting, at the transaction's line. A posting's own `filename` or `lineno`, which Beancount sets itself, is the engine's `P0012` since 0.25: it is reported, and the transaction still books, as in stock (`KEPT_DUPLICATE_KEY`, `parse-refused-directives.ts`, w6/m14)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `Duplicate metadata field on entry`, `Duplicate posting metadata field`                                                                                                                                                                                                                                                                                                                 | `stock-syntax-errors.ts`                                                                                                                  |
| `NEGATIVE_PRICE`                   | a negative per-unit or total price (`10 EUR @ -1.10 USD`), on the posting's line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `Negative prices are not allowed: -1.10 USD (see …)`                                                                                                                                                                                                                                                                                                                                    | `posting-syntax-errors.ts`                                                                                                                |
| `COST_MERGE`                       | a merge cost (`-5 HOOL {*}`), on the posting's line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `Cost merging is not supported yet`, `Duplicate merge-cost spec`                                                                                                                                                                                                                                                                                                                        | `posting-syntax-errors.ts`                                                                                                                |
| `DUPLICATE_COST_COMPONENT`         | a second amount, date or label in one `{…}`, on the posting's line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `Duplicate cost: …`, `Duplicate date: '2026-01-05'.`, `Duplicate label: 'b'.`                                                                                                                                                                                                                                                                                                           | `posting-syntax-errors.ts`                                                                                                                |
| `COST_PRICE_CURRENCY`              | a cost and a price in two currencies (`10 QAXR {100.00 USD} @ 90.00 EUR`, also `@@`), on the posting's line; `{}`, a cost with no currency and `{100 USD} @ 110 USD` stay clean, as in stock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `Cost and price currencies must match: USD != EUR`                                                                                                                                                                                                                                                                                                                                      | `posting-syntax-errors.ts`                                                                                                                |
| `TOTAL_COST_PER_UNIT`              | a per-unit cost inside a total cost (`{{100 # 5 USD}}`), on the posting's line; `{{1005 USD}}` and `{100 # 5 USD}` stay clean                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `Per-unit cost may not be specified using total cost syntax: 'CompoundAmount(…)'; ignoring per-unit cost`                                                                                                                                                                                                                                                                               | `posting-syntax-errors.ts`                                                                                                                |
| `TOTAL_PRICE_WITHOUT_UNITS`        | a total price on a posting with no units (`Expenses:Food  @@ 10.00 USD`), on the posting's line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `Total price on a posting without units: 10.00 USD.`                                                                                                                                                                                                                                                                                                                                    | `posting-syntax-errors.ts`                                                                                                                |
| `TAGS_AFTER_POSTING`               | a line of tags or links after a transaction's first posting, once per line, on the transaction's line; one before the first posting stays clean                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `Tags or links not allowed after first Posting: TagsLinks(tags={'late'}, links=set())`                                                                                                                                                                                                                                                                                                  | `stock-syntax-errors.ts`                                                                                                                  |
| `P0024`                            | a `\|` between a transaction header's strings (`* "payee" \| "narration"`), once per pipe, on the header's line, unless the same file set `option "allow_pipe_separator"` true above it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `Pipe symbol is deprecated.`                                                                                                                                                                                                                                                                                                                                                            | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | an account with a colon after it (`Assets:Cash:`), on a posting, an `open`, `close`, `pad`, `balance`, `note`, `document` or `custom` line, or a metadata value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `syntax error, unexpected COLON, expecting …` (the tokens stock expected there)                                                                                                                                                                                                                                                                                                         | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a string where a dated line's flag goes (`2026-09-02 "x"`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `syntax error, unexpected STRING`                                                                                                                                                                                                                                                                                                                                                       | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a number with no leading digit (`.50 USD`), at each one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `Invalid token: '.50'`                                                                                                                                                                                                                                                                                                                                                                  | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a currency that ends in `.`, `_` or `'` (`1 QAB.`, `commodity QAB_`), or a lone capital before one of `-'._` (`1 X.`), wherever it stands                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `Invalid token: '.'` (the token runs to the next whitespace: `{1 QAB.}` is `.}`)                                                                                                                                                                                                                                                                                                        | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a lone capital that goes on into no currency or account (`{1 X}`, `open Assets:Cash X,USD`, `1 X;note`, `X:`), one before a CRLF line's `\r`, and one that ends a file with no line break, wherever a currency stands (w31-routine/157)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `Invalid token: 'X}'` (to the next whitespace)                                                                                                                                                                                                                                                                                                                                          | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a keyword where a currency goes: `TRUE`, `FALSE` or `NULL` with a `-`, `.`, `_` or `'` after it in a posting's units, cost or price, a `commodity`, `price` or `balance` (`1 TRUE-`, `commodity FALSE-`), and alone too after a posting's number, in an `open` currency list, after a metadata value's number and (`NULL`) after a `custom` number (`ref: 1 TRUE`, w31-routine/157)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `syntax error, unexpected BOOL` (`NONE` for `NULL`), with the tokens stock expected there                                                                                                                                                                                                                                                                                               | `stock-syntax-errors.ts`, `posting-syntax-errors.ts`                                                                                      |
| `P0012`                            | a token after a line's last field, which the engine skips: after a `close` account, an `event` or `query` line's two strings, a `commodity`, `pad`, `price`, `balance` or `open` line, a `note` or `document` line's tags and links, a `custom` line's values, a metadata value, or a posting's amount, cost or price (`close Assets:Cash USD`, `event "a" "b" 1`, `1 QAB -`, `{1 USD}}`, w31-routine/157); one the engine refuses itself (a tag or a link after a directive's fields, as on a `close`, a link after a metadata value, a number after a posting's amount) is left to the engine's error, and still ends what stock reads of the directive. A tag after a metadata value (`invoice: "INV-1" #reimbursable`, `statement: "2026-02" #reconciled`) the engine reads clean, so it is reported here and the directive dropped, as stock drops it (w31-routine/305); `inv: #t` stays clean. Stock stops at the token, so what the engine refuses after it on the line (`"x" #t ^l`) gives way                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `syntax error, unexpected CURRENCY, expecting end of file or EOL` (the token, and the tokens stock expected there)                                                                                                                                                                                                                                                                      | `stock-syntax-errors.ts`, `posting-syntax-errors.ts`                                                                                      |
| `P0012`                            | a token in place of a dated directive's field (w31-routine/290): between its keyword and its first field, a doubled keyword (`2026-08-30 open open Assets:Wallet USD`, `close close`, `balance balance`, `price price`, `custom custom`), one written against the keyword (`openopen`, `open-`, `open1`, `open*`, which stock's lexer reads as two tokens), a date typed twice (`open 2026-01-01 Assets:Bank`), a currency, number, bool, `NULL`, `txn` or punctuation (`open 1 …`, `note * …`, `commodity TRUE EUR`); and such a token before a later fixed field (`pad Assets:Cash pad Equity:Opening`, `note Assets:Cash 1 "x"`, `event "a" * "b"`). Stock's grammar takes only the field there, an account (`ACCOUNT`), a quoted string (`STRING`) or a currency (`CAPITAL or CURRENCY`), and drops the directive. The engine skipped the token and read the directive, so the account opened, the close and the balance took effect, the note, pad, price and commodity were kept, and a write previewed "No new bean-check errors"; now each is stock's error at the token, and the directive is handed to the engine blank (`directivesStockDrops`), so a posting to the account reads `was never opened`, as stock's `Invalid reference to unknown account` does. Where the engine refuses the token itself (a tag, a link or a string after `open`, `balance 1 …`, a bare `commodity TRUE`), its error stands, and the directive is dropped all the same. A misspelled keyword (`opens`, `Open`, `open_`) keeps the lexer's error. `yarn verify:rustledger` (`scripts/directive-field-tokens.ts`) fails once the raw engine refuses `open open` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `syntax error, unexpected OPEN, expecting ACCOUNT` (`CLOSE`, `DATE`, `NUMBER`, `BOOL`, `ASTERISK`, …; `expecting STRING`, `expecting CAPITAL or CURRENCY`)                                                                                                                                                                                                                              | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a `NULL` among a `custom` directive's values (w31-routine/288): alone, first, or after a string, date, bool, account or amount (`custom "x" NULL`, `custom "budget" Expenses:Food "monthly" NULL`, `custom "x" 5 USD NULL`). Stock's grammar takes a `custom` value as a string, date, bool, account or amount, and `NULL` (its lexer's `NONE`) only as a metadata value, so stock drops the directive. The engine read the `NULL` as no value with no error, so the directive was kept without it and a write previewed clean; now it is dropped with stock's error. Right after a number it is the keyword row's error above; `key: NULL` metadata on a `custom` directive stays clean. `yarn verify:rustledger` (`scripts/custom-null-values.ts`) fails once the raw engine refuses the `NULL` itself, when the error would be reported twice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `syntax error, unexpected NONE`                                                                                                                                                                                                                                                                                                                                                         | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a currency that ends in `-` (`1 QAB-`), on a posting's units, cost or price, an `open`, `commodity`, `price` (the quoted currency) or `balance` line, or a metadata value; `price QAB- 1.00 USD` stays clean, since stock reads `price QAB -1.00 USD`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `syntax error, unexpected MINUS, expecting …` (the tokens stock expected there)                                                                                                                                                                                                                                                                                                         | `stock-syntax-errors.ts`, `posting-syntax-errors.ts`                                                                                      |
| `P0012`                            | a `custom` amount whose currency ends in `-` (`custom "budget" 1 QAB-`), where stock reads the `-` as the next value's sign and refuses the token after it; a line's end is reported on the next line, as stock does, and a number after it stays clean                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `syntax error, unexpected EOL, expecting PLUS or MINUS or LPAREN or NUMBER` (or `STRING`, `DATE`, `BOOL`, `ACCOUNT`, `end of file`)                                                                                                                                                                                                                                                     | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a cost the engine reads short (w31-routine/242): a second number in one of its amounts, as a thousands group written with a space (`2 QAR {1 500.00 USD}`, `{{3 000.00 USD}}`, `{1 (5) USD}`; after a `#` number, `{10 # 1 500 USD}`), which the engine skipped, keeping the first, and a second cost or one after the price (`{1 USD} {1500 USD}`, `{10 USD} {{20 USD}}`, `@ 2 USD {3 USD}`), on the posting's line. Stock drops the transaction, so the engine is handed none of it (`cost-read-short.ts` blanks its lines): its lots and legs leave every balance, BQL and the journal. Where the first error in it is one only the engine reports, this one stands in for it. `{1,500.00 USD}`, `{1 -5 USD}` and `{1 * 5 USD}` stay clean, and a cost the engine refuses itself (`{10 USD 2026-01-01}`, `{1 USD 2}`, `{1 USD EUR}`) keeps the engine's error alone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `syntax error, unexpected NUMBER, expecting RCURL or COMMA` (`RCURLCURL or COMMA` in `{{…}}`, `CAPITAL or CURRENCY` after a `#` number), `syntax error, unexpected LCURL, expecting end of file or EOL or ATAT or AT` (`end of file or EOL` after the price)                                                                                                                            | `stock-syntax-errors.ts`, `posting-syntax-errors.ts`, `cost-read-short.ts`                                                                |
| `P0012`                            | a token stock's grammar refuses inside a cost, before its close (w31-routine/291): punctuation, a tag, a link, a keyword, an account or a key where a number, a `#`, a currency or the cost's close or comma goes (`2 QAR {10.00 \| USD}`, `{10.00 : USD}`, `{10.00 #lot USD}`, `{~10.00 USD}`, `{10.00 USD, #lot}`, `{2^00.00 USD}`), a misplaced parenthesis (`{10.0)0 USD}`, `{{20.0)0 USD}}`), an operator with no operand after it (`{10.00 * USD}`), a `#` with no currency after it (`{10 # \| USD}`), and an empty component after a comma (`{1 USD,}`). The cost is read as stock's `cost_spec` reads it, and the error names the tokens stock's parser expected where its default reductions left it. The engine skipped the token and booked the lot, so the balance after it passed and a write previewed "No new bean-check errors"; now the transaction is handed to the engine blank (`directivesStockDrops`), as stock drops it, and the balance after it fails as in stock. A first component stock takes empty (`{, 1 USD}`) stays clean, and where the engine refuses the token itself (a token after the cost's currency, date or label: `{10.00 USD \|}`, `{10.00 USD "lot"}`), its error stands, and the transaction is dropped all the same. `yarn verify:rustledger` (`scripts/cost-spec-tokens.ts`) fails once the raw engine refuses `{10.00 \| USD}` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `syntax error, unexpected PIPE, expecting RCURL or COMMA` (`RCURLCURL or COMMA` in `{{…}}`; `expecting HASH or CAPITAL or CURRENCY` where a component reads no number, `CAPITAL or CURRENCY` after a `#`, `PLUS or MINUS or LPAREN or NUMBER` after an operator; none listed inside a `(`)                                                                                              | `stock-syntax-errors.ts`, `posting-syntax-errors.ts`                                                                                      |
| `P0012`                            | a posting's units or price that end in an operator, a sign or a `(` (w31-routine/292): `Assets:Cash  -5.00 +`, `-5.00 *`, `(5) +`, `10 EUR @ 1.10 +`, `@@ 11 /`, `{200.00 USD} @ 210 *`, a bare `@ +`, and units with no currency before a cost or price (`3 @@ 7 *`); and an operator stock's grammar finds no operand after, on the same line (`5 - @ 1 USD`, `-5.00 + "s"`, `1,000.00-/`; inside a `(`, `(5 + 1 USD`). Stock's grammar wants an operand and meets the line's end, which it places on the next line (`end of file` on a file's last line), and drops the transaction. The engine read past the operator with no parse error, and the scan, taking the error for the engine's, handed it the transaction blank, so it was neither booked nor reported and a write previewed "No new bean-check errors"; now stock's error is reported at its line and the transaction is dropped. Where the engine refuses the line itself (`- (`, `(5 +`, `-5.00 + USD`), its own error stands, and the transaction is dropped all the same. A complete expression (`-5.00 + 1 USD`) books as before, and a division by zero is left to the engine. `yarn verify:rustledger` (`scripts/posting-operator-ends.ts`) fails once the raw engine refuses `-5.00 +` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `syntax error, unexpected EOL, expecting PLUS or MINUS or LPAREN or NUMBER` (`end of file`; `unexpected AT` and the like at a token; none listed inside a `(`)                                                                                                                                                                                                                          | `stock-syntax-errors.ts`, `posting-syntax-errors.ts`                                                                                      |
| `P0012`                            | a number expression nested more than 500 levels deep, anywhere one is read (w31-routine/293): each `(` and each sign before a number opens a level until the number is read, so `((((…5 USD` with 501 `(`, 501 signs (`----…5`) and `-(-(…5))` with 251 pairs are each one, in a posting's units, cost or price, a metadata value, a `balance`, `price` or `custom` line, or a statement. The scans that read a line as stock does recursed once per `(` and sign and overflowed the stack at about 3,000 `(` or 10,000 signs, and rustledger 0.24.0's parser overflows its own at about 4,500 `(` in a worker, so one such line failed every read of its ledger (`RustLedger worker failed`). The scans now read an expression in a loop, and the directive or line that holds a deep one is handed to the engine blank (`withoutDeepExpressions`), so the rest of the ledger loads and a write previewing one is refused without `allowInvalid`. Stock 3.2.3 reads up to about 10,000 levels and then reads none of the file (`MemoryError: Parser ran out of memory`); between 501 and that, it books what this service refuses. Strings, comments and lines Beancount skips are left alone. `yarn verify:rustledger` (`scripts/deep-expressions.ts`) loads 100,000-deep rows through the live engine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `Number expression nested more than 500 levels deep` (at the expression's first token)                                                                                                                                                                                                                                                                                                  | `deep-expressions.ts`, `parseable-files.ts`, `stock-syntax-errors.ts`, `posting-syntax-errors.ts`, `stock-token-walk.ts`                  |
| `P0012`                            | a token after a posting's number that has no currency, in its units or its price (w31-routine/297): `Assets:Cash  -3.00 #food`, `-3.00 ^r-1`, `-3.00 "memo"`, `-3.00 Assets:Bank`, `-3.00 2026-08-30`, `-3.00 ,` (and `-3.00,`), `:`, `\|`, `~`, `!`, `)`, `}`, `-3.00 USD @ 1 #food`, and one after a price with no number either (`@ #food`). Stock's grammar takes only the line's end there, or a cost or a price after the units, as after a currency (the w31-routine/157 row), and drops the transaction. The engine skipped the token and booked the leg with its currency inferred, so the balance after it passed and a write previewed "No new bean-check errors"; now stock's error is reported at the token and the transaction is handed to the engine blank (`directivesStockDrops`). Where the engine refuses the line itself (`-3.00 7`, `-3.00 (`, `4.50 , USD`, `@ ,`), its own error stands, and the transaction is dropped all the same. `-3.00`, `-3.00 ; #food` and `-3.00 USD` stay clean. `yarn verify:rustledger` (`scripts/bare-number-tokens.ts`) fails once the raw engine refuses `-3.00 #food` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `syntax error, unexpected TAG, expecting end of file or EOL or ATAT or AT` (`end of file or EOL` after the price)                                                                                                                                                                                                                                                                       | `stock-syntax-errors.ts`, `posting-syntax-errors.ts`                                                                                      |
| `P0012`                            | a token where stock's grammar needs another, which the engine reads past (w31-routine/243): after an `open` currency list's comma (`USD,`, `USD,,EUR`, `USD, "FIFO"`; an empty list then `,USD` stays clean), between a `balance` or `price` amount's number and its currency (`49.75 ~ 0.01, USD`), after a number expression's operator or in place of its `)`, in any reading's number (`ref: 1 +`, `(1 USD`), and a `(` after a metadata value's number. A line's end is reported on the next line, as stock does. Where the engine raises its own parse error on the line read (`USD, #tag`, `49.75 ~ 0.01 ,`), that error stands alone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `syntax error, unexpected EOL, expecting CAPITAL or CURRENCY`, `syntax error, unexpected COMMA` (no list after an amount's number), `… expecting PLUS or MINUS or LPAREN or NUMBER`                                                                                                                                                                                                     | `stock-syntax-errors.ts`, `stock-token-walk.ts`                                                                                           |
| `P0012`                            | an `option`, `plugin`, `include`, `pushtag`, `poptag`, `pushmeta` or `popmeta` line short of its fields or with one too many (w31-routine/243): `option` takes two strings (`option "title"`), `plugin` one or two, `include` one, a tag stack statement one tag, `pushmeta` a key and at most one value (`pushmeta trip: "a" "b"`), `popmeta` a key. Stock drops the statement and stays quiet after it as after any error. A token its lexer cannot read on the line (`include "2024.bean" archived`, `# archived` after the path, `plugin "…" extra`, `1,00`) is its `Invalid token` (or `Invalid number format`), each one reported, and drops the statement too (w31-routine/286). A column-0 `option`, `include`, `plugin` or stack statement it refused is handed to the engine blank (`withoutRefusedStatements`, `parseable-files.ts`; `option` since w31-routine/294), so it loads no file, runs no plugin, and pushes or pops nothing: `include "2024.bean" "2025.bean"` and `include "2024.bean" #archived` load neither file and the include scan lists none (`extractIncludeTargets`), an account the refused plugin would open is never opened, entries under the refused `pushmeta` lose the key, and its `popmeta` is the engine's `popmeta attempted on key … which was never pushed` (stock: `Attempting to pop absent metadata key`). One refused for a declaration after its fields (`plugin "…" include "x"`) gives way to that declaration (w31-routine/285). An `include` indented alone, not in a dated directive, is still loaded by the engine whatever follows its path, where stock refuses it after its `unexpected INDENT`; an `option` with a token after its value is the w31-routine/184 row's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `syntax error, unexpected EOL, expecting STRING`, `syntax error, unexpected STRING, expecting end of file or EOL`, `syntax error, unexpected HASH, expecting end of file or EOL`, `Invalid token: 'archived'`                                                                                                                                                                           | `stock-statements.ts`, `stock-syntax-errors.ts`, `parseable-files.ts`, `file-map-loader.ts`                                               |
| `P0012`                            | a token written against a statement's keyword (w31-routine/294): stock's lexer reads `pushtag1`, `pushtagX`, `pushtag-`, `pushtag&`, `pushtag"q"`, `includes`, `plugins`, `options`, `pushmeta-` or `popmeta1` as the keyword and a token after it (`STATEMENT_KEYWORD_RE`, `tag-lines.ts`), which its grammar refuses (`syntax error, unexpected NUMBER, expecting TAG`) or its lexer does (`Invalid token: 's'`), and drops the statement. rustledger 0.24.0 read the keyword as the statement and skipped the token, so the file loaded, the plugin ran, the option was set and the tag or key was pushed or popped, with no error for a digit, a capital, `-`, `&` or `"`. Such a line now starts a statement's block (`splitIntoBlocks`), reports stock's error, and is handed to the engine blank (`withoutRefusedStatements`, which reads `option` too now, and blanks a refused statement's indented lines with it, which stock drops unheard, unless a declaration may start on one), so a `poptag` below it is the engine's `poptag attempted on tag … which was never pushed` (stock: `Attempting to pop absent tag`). A doubled keyword (`pushtagpushtag #trip`, `includeinclude "x"`) or another one written against it (`pushtaginclude "x"`) is stock's error at the second keyword, which stock reads on from, as the engine and the include scan now do (`statementTrailerStop`). A field written against the keyword (`pushtag#trip`, `plugin"…"`, `option"title" "x"`) is read, and a key (`pushtag:`) starts no statement. `yarn verify:rustledger` (`scripts/glued-statement-keywords.ts`) fails once the raw engine refuses `pushtag1 #trip` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `syntax error, unexpected NUMBER, expecting TAG` (`CAPITAL`, `MINUS`, `FLAG`, `STRING`, `PUSHTAG`, …; `expecting STRING`, `expecting KEY`), `Invalid token: 's'`                                                                                                                                                                                                                        | `tag-lines.ts`, `stock-statements.ts`, `source-slice.ts`, `parseable-files.ts`                                                            |
| `P0012`                            | a `\|` after a transaction header's tags or links (`* "x" #tag \|`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `syntax error, unexpected PIPE, expecting end of file or EOL or TAG or LINK`                                                                                                                                                                                                                                                                                                            | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | an indented `;` comment or `*` org-mode line that no dated directive's block holds: after a blank or whitespace-only line, a column-0 comment or org-mode line, an `option`, `plugin`, `include`, `pushtag` or other non-dated line, or on a file's first line (w31-routine/240). One straight under a dated directive's header, posting or metadata line stays clean, as does one inside a string. After it, and after a directive stock refused, stock's parser reports nothing until it has shifted three more tokens, so a second one with at most one blank or comment line between them is not reported; any other stray indented line is the engine's own `parse error: unexpected input`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `syntax error, unexpected INDENT`                                                                                                                                                                                                                                                                                                                                                       | `stock-syntax-errors.ts`                                                                                                                  |
| `P0012`                            | a column-0 line stock's lexer does not skip (w31-routine/244). It skips a line that starts with `*`, `#`, `:`, `!`, `&`, `?` or `%` only when another character follows (a CRLF's `\r` counts), and reads `#` and a tag character as a tag: `#TODO reconcile`, `#2026`, `#comment`, `#a`, `#.` start with a tag, and a line holding only `#`, `*`, `:`, `!`, `&`, `?` or `%` is a token of its own. Each invalid token after the tag is reported too (`Invalid token: 'reconcile'`). After one, stock's parser reports nothing until it has shifted three more tokens, as after any error, though its lexer still reports an invalid token. `# comment`, `#!x`, `#+TITLE`, `##x`, `#été`, `* heading`, `*bold*`, `:tag:`, `!x` stay clean. The engine is handed a lone character as a `;` comment. The rest of a tag line is read as stock reads it (w31-routine/269, `tag-lines.ts`): its parser drops each token after the tag up to a date, and a dated directive that starts there books with its indented lines (`#review 2026-08-30 * "Coffee"`, `#a 2026-08-01 open Assets:Wallet`), so the engine is handed the line from the date on, the tag's columns moved to after the date (`withDeclarationsRecovered`); where the engine refuses that directive, stock's parser, still quiet, drops it without a word, and the engine's parse error gives way. A quote before any directive (`#NOTE bought a 27" monitor`) opens a string that runs to the next `"` in the file: the engine is handed blank every line from the tag line to the one that quote is on, with the indented lines below it, as for a stray quote, and each token stock's lexer refuses after the string closes is reported (`Invalid token: 'Coffee'`). Any other tag line is handed as a `;` comment. A statement after a tag (`#a pushtag #trip`, `#a include …`), which stock applies, is read too, as the w31-routine/285 row reads it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `syntax error, unexpected TAG`, `… unexpected HASH` (`ASTERISK`, `COLON`, `FLAG`), `Invalid token: '…'`                                                                                                                                                                                                                                                                                 | `stock-syntax-errors.ts`, `tag-lines.ts`, `stray-quotes.ts`, `parseable-files.ts`                                                         |
| `P0012`                            | a bool spelled `true`, `True`, `false` or `False` (w31-routine/248), and a word that starts with one (`true,`, `trueX`, `true"x"`), wherever stock's lexer meets it after a space or a tab: a metadata value on any directive or posting, a `custom` value, a `pushmeta` value, after a header's strings or a posting's amount. Stock's bools are `TRUE` and `FALSE`; it drops the directive or statement, and the engine read a bool. The engine is handed no dated directive that holds one (`withoutLowercaseBoolDirectives`), so its postings, its `open` and a check_closing `closing: true` count nowhere and a balance after it fails as stock's does, and no stack statement that does, so `pushmeta k: true` pushes nothing and the `popmeta` below it is the engine's `popmeta attempted on key … which was never pushed`. An engine error on the directive's lines leaves with it. `TRUE`, `FALSE`, `"true"`, a key (`true:`), an account (`True:Cash`), a tag, and a word at column 0 stay as they were; `yes`, `null`, `None` and `tRUE` are the engine's own `parse error`, read as the w31-routine/255 row reads it. An `option` it ends is not set by either; a `plugin` or `include` it ends is neither run nor loaded (w31-routine/286)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `Invalid token: 'true'` (the token runs to the next whitespace: `true,`)                                                                                                                                                                                                                                                                                                                | `lowercase-bools.ts`, `stock-syntax-errors.ts`, `parseable-files.ts`, `stock-statements.ts`                                               |
| `P0012`                            | a line of a dated directive the engine refuses with its own parse error (w31-routine/255): a token stock's lexer cannot read (`source: bank`, `note: two words`, `kk: null`, `kk: None`, a one-letter or capitalised key `k: "x"`, `Source: "x"`, `hello world`, `Expenses:Food  10.00 USD extra`, a lowercase currency `10.00 usd`, `$10.00`, `expenses:food`, `ref: abc` under a posting), a number not grouped in threes (`10,00 USD`), or a transaction's body line no posting, key or tags line starts with (`- note`, `5 USD`, `txn`). Stock drops the directive at its first syntax error; the engine skipped the line or the token and kept the rest, so `10.00 usd` booked `10.00 USD`, `10,00 USD` booked `10 USD`, and a `balance` after the entry passed where stock's failed. A load whose engine reports a syntax error is located, and the engine is handed each dated directive it refused a line of blank, line breaks kept (`parse-refused-directives.ts`, `ledgerFromFiles` in `engine.ts`): its postings leave every balance, BQL, the journal and the write previews. Stock's words, where its lexer or the line's first token gives them, stand in for the engine's `parse error: unexpected input` on that line, and each invalid token on it is reported; elsewhere the engine's located error stands (a number after a posting's amount, `{10 USD 2}`, a header's third string). A posting flag written against its account (`!Assets:Cash`), which stock reads, reaches the engine spaced and is no refused line (w31-routine/256, below). `source: "bank"` stays clean. A line the engine reads clean and the scan above refuses (`Expenses:Food:`, `1.00 USD,`, `ref: (1`) is dropped too (w31-routine/274, below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `Invalid token: 'bank'` (to the next whitespace), `ValueError: Invalid number format: '10,00'`, `syntax error, unexpected MINUS, expecting end of file or EOL or TAG or LINK`                                                                                                                                                                                                           | `parse-refused-directives.ts`, `stock-syntax-errors.ts`, `engine.ts`                                                                      |
| `P0012`                            | a number whose commas stock refuses, wherever its lexer reads one on a dated directive's line or an indented line (w31-routine/321): a metadata value on any directive or posting (`note: 1,2`, `amt: 12,34.5 USD`, `ref: 1,2 + 1`), a cost or total cost in any place (`{1,2 USD}`, `{1 # 12,34.5 USD}`), a price, a balance tolerance (`0 ~ 1,2 USD`), a `custom` value, and a number after an `event`, `note`, `document`, `query` or `open` line's fields. Stock's `pydecimal_from_cstring` checks no comma among a number's first three characters, then wants three digits before each later comma and after the last (`stockReadsCommas`), so `1,234` and `1,,234` read and `1,2`, `1,00`, `1234,567` and `12,,345` do not. rustledger 0.24.0 read `note: 1,2` as `1` and the rest clean: the scan dropped such a transaction with no error, or the engine kept it. Now stock's error is reported at the number and the directive is dropped (`stock-numbers.ts`). The engine refuses `1,,234` in an amount, so it is handed `01,234` (`withDoubleCommasRead`), the number stock reads, at the same columns. A syntax error before the number on its line (`-5, USD {1,2 USD}`) is reported beside it, as stock does, and the engine's error gives way after a string over two lines (`"a⏎b" 1,2`) and on a stray indented line where stock's parser is quiet. Strings, comments, accounts (`Assets:Cash:1,2`) and currencies (`USD1,2`) are left alone; column-0 lines and statements keep their own rows. `yarn verify:rustledger` (`scripts/misgrouped-numbers.ts`) fails once the raw engine refuses `note: 1,2` or reads `1,,000.00 USD` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `ValueError: Invalid number format: '1,2'`                                                                                                                                                                                                                                                                                                                                              | `stock-numbers.ts`, `stock-syntax-errors.ts`, `posting-syntax-errors.ts`, `parseable-files.ts`                                            |
| `P0012`                            | a date that is no calendar day, in any position stock's lexer reads a date (w31-routine/259): a metadata value on any directive or posting (`due: 2026-02-30`, `posted: 0000-00-00`), a `custom` value (`2026-13-01`), a cost's date (`{6 USD, 2026-13-05}`), a `pushmeta` value, a directive's own date (`2026-02-30 *`), and one where the grammar wants an amount (`balance Assets:Cash  2026-02-30 USD`), in any spelling (`2026/02/30`, `2026-02-030`, `10000-01-01`). Stock builds each date with Python's `datetime.date`, each part read as a C `int`, and drops the directive or statement at its `ValueError`; the engine refused only a directive's own date, read a metadata or `custom` value as `null` or a difference of numbers (`10000-01-01` read 9998), and a cost's date as the transaction's, so the transaction counted in every balance. The engine is handed no dated directive that holds one (`withoutRefusedDateDirectives`), its own date included, so stock's words stand in for the engine's there too, and no stack statement that does (`stockRefusesStatement`), so `pushmeta due: 2026-02-30` pushes nothing. A syntax error at the same token is not reported: stock's parser is handed the lexer's error, not the date. A calendar day (`2024-02-29`, `2026-02-028`, `4294967297-01-01`, which stock's `int` reads as `0001-01-01`), a quoted value (`"0000-00-00"`), and a date inside a string, a `;` comment, an account, a tag, a link, a currency or a number stay as they were. A directive dropped for its date reports none of the engine's own parse errors in it, so a second refused token there (`source: bank`) is not reported, as with a lowercase bool                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `ValueError: day is out of range for month`, `month must be in 1..12`, `year 0 is out of range`                                                                                                                                                                                                                                                                                         | `refused-dates.ts`, `stock-syntax-errors.ts`, `parseable-files.ts`, `stock-statements.ts`                                                 |
| `P0012`                            | a `"` stock's lexer reads inside an invalid token (w31-routine/266): after a word (`"Dell 27" Monitor"`, `"Pizza 12"large"`), after `$` (`$5"`), in metadata, a `note`, an `event`, an `option` (`"Joe"s Books"` is `s`, then `Books"`), after a posting's amount, an even number of them (`"Movie "Up" tickets"`), and a string that a `\` ends its line in (`"first line \`), which cannot close. Stock opens a string only where a token starts and the string closes, reads the token to the next whitespace, drops the directive or statement and reads the next line as usual; the engine opened a string at the quote that ran to the next `"` in the file, so each later directive was `parse error: unexpected input` and lost, and a scanner here read a `true` or a `2026-02-30` inside a later narration as a token. `stray-quotes.ts` reads the file token by token as stock's lexer does, behind a pass over its quotes that a ledger whose strings each open after a blank and close on their line costs nothing more. The engine is handed blank the block that holds one, or the line that does with the indented lines below it (`withoutStrayQuoteDirectives`, first in `parseableFiles`), so every scan after it reads the strings stock reads; `splitIntoBlocks` and `stockSyntaxErrors` read the file with the quote masked. Each token stock's lexer refuses on the lines blanked is reported, and an indented one no directive holds is `unexpected INDENT` too. Before a CRLF, a `\` escapes the `\r` and stock's string closes. A quote that opens a string where a token starts (`USD"x"`, `{"lot"}`) and one in a `;` comment or a line Beancount skips stay as they were                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `Invalid token: 'Monitor"'` (to the next whitespace), `Invalid token: '"first'`                                                                                                                                                                                                                                                                                                         | `stray-quotes.ts`, `source-slice.ts`, `parseable-files.ts`, `stock-syntax-errors.ts`                                                      |
| `P0012`                            | a column-0 line of text that starts no entry (w31-routine/270): a note typed without its `;`, a line pasted from a statement. Where stock's lexer refuses the token it starts with (`remember to ask for a receipt`, `Amex card`, `Paid`, `café receipt`, `$4.50 paid`, `= x`, `1,00 coffee`, a `2026-13-45` header), its parser, which still needed that token to tell whether the dated directive straight above went on, drops that directive too: a transaction, `open`, `balance`, `pad`, `price`, `note` or any other, with only its own indented lines between (an indented `;` comment included). A blank or whitespace-only line, a column-0 `;` comment or a line Beancount skips ends the directive first, and so does a line whose first token stock reads (`TODO check this`, `12 coffees`, `- x`, `Assets:Cash`, a string), which is its `syntax error, unexpected …` where its parser is not quiet; a statement above (`option`, `pushtag`, `plugin`) is never dropped. The engine skipped the line and kept the directive, so a `balance` after a coffee passed where stock's failed, and the line read `parse error: unexpected input`. The engine is handed the directive blank (`withoutDirectivesAboveRefusedLines`, in `parseableFiles`), its keys, tags and commodity go unchecked, and each token stock's lexer refuses in it is reported. Its own first syntax error, which stock's parser reports before the line below drops it, is reported too (w31-routine/344): the engine is handed the directive alone for its errors (`directivesAboveRefusedLineErrors`, in `ledgerFromFiles`), so a posting's `4.50 USD 2.00` or an unclosed `{` keeps the engine's error, as with no line below; where the scan has stock's words for the error (`(4.50 USD`, `4.50 + USD`, a number after the header), they stand in for it. Only the first line it refuses counts, and a check stock makes only once it has read the directive (`Too many strings on transaction description`, an `open`'s booking method) is left out. Stock's errors stand in for the engine's on the line. A line that starts with a date or a statement keyword stock reads on (`2026-08-30USD`, `includeX`) is not read, unless the next token is one stock's lexer refuses (`optional text`, `2026-08-30x y`); straight after another error, where stock's parser is quiet, the engine's error on a date with a token written against it that starts no entry (`2026-08-30TRUE`) gives way (w31-routine/337). A string that runs on from the line is read as the w31-routine/299 row reads it; a date after the text that starts a directive stock books (`remember 2026-08-31 * "Tea"`) is read as the w31-routine/285 row reads it                                                                                                                                                                                                                                                                                                                        | `Invalid token: 'remember'` (each token), `ValueError: Invalid number format: '1,00'`, `syntax error, unexpected CURRENCY`                                                                                                                                                                                                                                                              | `parse-refused-directives.ts`, `stock-syntax-errors.ts`, `parseable-files.ts`, `engine.ts`                                                |
| `P0012`                            | a quote on a line stock's parser refuses (w31-routine/299): a line of text (`Returned the 27" monitor, refund pending`, `Ask about "refund`, `"Returned the monitor`), one that starts with a number, an account or a date stock does not read (`27" monitor returned`, `2026"-08-30 open …`), or an indented line no dated directive holds (after a blank line, a comment, a line Beancount skips, a statement or such a line). Stock's parser refuses the line's first token, or its INDENT, and drops each token after it up to a declaration's start, so the string the quote opens runs to the next `"` in the file and is dropped too: the entry that quote opened is dropped, and every later one booked. The engine was handed the opening quote with the closing one blank, so its string ran on and lost every later entry without a word, and a `balance` after it was never checked. `stray-quotes.ts` names that string as it names a tag line's (`runaway`), so the engine is handed blank every line from the line to the one its closing quote is on, with the indented lines below that one, and the masked text reads it as blanks. The line's words are reported as any line of text's (`Invalid token: 'Returned'`, `syntax error, unexpected NUMBER`, `… INDENT`), and each token after the string closes with a hint naming the quote above (`Invalid token: 'Bakery"'`); a string that starts the line is `syntax error, unexpected STRING` on the line it closes on. An indented line a dated directive holds is the directive's (w31-routine/255), and a string a metadata value runs on in is read as before. Not read: a declaration after the closing quote on its line (`x" 2026-08-31 * "Bakery"`), which stock books, as for a tag line's string                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `Invalid token: 'Bakery"'`, `syntax error, unexpected STRING`                                                                                                                                                                                                                                                                                                                           | `stray-quotes.ts`, `source-slice.ts`, `stock-syntax-errors.ts`, `parseable-files.ts`                                                      |
| `P0012`                            | a declaration stock's parser reads past an error on its line (w31-routine/285): a transaction, `balance`, `open` or other dated directive, or an `include`, `option`, `plugin`, `pushtag`, `poptag`, `pushmeta` or `popmeta`, after a column-0 token stock refuses (`// 2026-08-30 * "Coffee"`, `-- …`, `TODO: …`, `old …`, `x include "2024.bean"`, `#TODO include …`), after a statement's fields (`option "title" "x" include "2024.bean"`, `plugin "…" include …`, `include "a" include "b"`), or on an indented line of a dated directive (`  include "2024.bean"` under a posting, `  2026-08-30 * …`). Stock's parser, recovering from its error, drops each token up to a date and the flag or keyword after it, or a statement's keyword, and reads what starts there with its indented lines: the coffee books, the file loads, the tag is pushed, the plugin runs, and a directive an indented one is in is dropped. rustledger 0.24 refused the line and the postings under it, so a balance stock passed failed and an included file's entries counted nowhere. The engine is handed the declaration from the line's start, the columns before it moved to after its date or keyword (`withDeclarationsRecovered`), and a directive an indented one is in as spaces; the include, plugin and option scans read the same (`extractIncludeTargets`, `scanDirectives`, `beancount-options.ts`). What stock says of the line before the declaration is reported; after a declaration read clean its parser is heard again, and one the engine refuses is dropped without a word, as stock's quiet parser drops it. A statement stock refuses in turn (`// include "x" junk`) is read as no declaration. A line stock skips (`* …`, `# …`, `; …`) stays a comment. An entry so read has no block of its own, so an edit or delete of it finds none rather than an identical entry's (`source-slice-resolver.ts`). A string in the declaration that its line does not close (`old 2026-08-30 * "Cafe" "Latte`, or one after an indent, w31-routine/301) runs to the next `"` in the file as a column-0 directive's does, so where that quote lands in an invalid token (`Bakery"`) stock drops the declaration and that entry and books every later one: the engine is handed both blank (`strayQuoteLineRanges` starts a block at such a line), where it had been handed the declaration with the closing quote blank and its string ran on and lost every later entry; the line's words keep a line of text's hints, and `splitIntoBlocks` reads a date-like line inside such a string as its text. A stray quote indented under a statement drops that line, not the statement. An indented line with a declaration after its first token (`  x 2026-08-30 * …`, `  Assets:Cash -5.00 USD 2026-08-30 * …`) is the w31-routine/289 row's, and a dated directive's header with a declaration after it (`2026-08-30 * "a" include "x"`) the w31-routine/287 row's                                                                                | `syntax error, unexpected SLASH` (`MINUS`, `CURRENCY`, `TAG`), `Invalid token: 'old'`, `syntax error, unexpected INCLUDE, expecting end of file or EOL or TAG or LINK` (`… or KEY`)                                                                                                                                                                                                     | `tag-lines.ts`, `parseable-files.ts`, `stock-statements.ts`, `stock-syntax-errors.ts`, `file-map-loader.ts`, `plugins/collect-plugins.ts` |
| `P0012`                            | a dated line stock's parser refuses partway (w31-routine/287): a second date typed in front of the real one (`2026-08-30 2026-08-31 * "Coffee"`, `2026-08-30 // 2026-08-31 * …`), a statement's keyword after a date (`2026-01-31 include "2024.bean"`, `2026-01-31 pushtag #trip`), or two declarations run together on one line where a line break was lost (`2026-08-29 balance Assets:Cash 49.75 USD 2026-08-30 * "Coffee"`, after an `open`, `close`, `commodity`, `pad`, `price`, `event`, `query`, `note`, `document` or a transaction's header, or `2026-08-30 * "a" include "2024.bean"`). Stock's parser reports the first token the directive's grammar refuses (`tag-lines.ts` `datedLineError`), drops the directive there, and reads on from that token as the w31-routine/285 row reads a line: the coffee books with its postings, the account opens, the balance is checked, the file loads, the tag is pushed, the option is set and the plugin runs. A `custom` value may be a date, so `2026-08-30 custom "budget" 2026-08-31 * "Coffee"` reads nothing after it. rustledger 0.24 refused the line and every posting under it, so a balance stock passed failed. The engine is handed the declaration from the line's start (`withDeclarationsRecovered`), and the declaration read is checked as any dated directive is, after the error, so the dropped directive's block is not dropped with it; each declaration read in turn on the line before it reports its own error once stock's parser has shifted three of its tokens (`… balance … 2026-08-30 note Assets:Cash "n" 2026-08-31 * "c"`), and one stock refuses in turn with none after it is dropped, as stock drops it. The include, plugin and option scans read the same (`extractIncludeTargets`, `scanDirectives`, `beancount-options.ts`), and an entry so read has no block of its own to edit (`source-slice-resolver.ts`). Not read: the account-name, interpolation and tolerance option readers outside `parseableFiles` (as for w31-routine/285), a recovered directive's same-day order against entries of another kind (`entry-sort-order.ts` reads the line as written), and a stray indented line under a recovered statement, which the engine refuses line by line where stock reports one `unexpected INDENT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `syntax error, unexpected DATE` (`SLASH`, `NUMBER`, `INCLUDE`, `PUSHTAG`, …), `syntax error, unexpected DATE, expecting end of file or EOL` (`… or TAG or LINK`)                                                                                                                                                                                                                        | `tag-lines.ts`, `parseable-files.ts`, `stock-statements.ts`, `stock-syntax-errors.ts`, `file-map-loader.ts`, `source-slice-resolver.ts`   |
| `P0012`                            | a declaration run onto an indented line of a dated directive (w31-routine/289): a transaction's header, an `open`, a `balance` or another dated directive, or an `include`, `option`, `plugin`, `pushtag` or other statement, after a posting's fields (`  Assets:Cash  -2.00 USD 2026-08-31 * "Coffee"`, with a cost, a price, a flag or no amount), a metadata line's (`  receipt: "r-1" 2026-08-31 * …`, `  ref: "x" pushtag #trip`, on any dated directive) or a tags line's (`  #t 2026-08-31 * …`), or after a token stock refuses there (`  x 2026-08-31 * …`, `  Assets:Cash -5.00 USD junk 2026-08-31 * …`): a line break lost between a posting and the next header. Stock's parser reads the line as a posting, a key and its value, or tags and links (`tag-lines.ts` `indentedLineError`; any other directive's line only as a key and its value), reports the first token it refuses, drops the directive the line is in, and reads on from that token as the w31-routine/285 row reads a line: the coffee books with the postings under it, the account opens, the balance is checked, the file loads, the tag is pushed and the option is set. A date that is a metadata value or a cost's (`  due: 2026-08-31 * "y"`, `{5 USD, 2026-08-30} * "y"`) is that value, so the line reads nothing after it. rustledger 0.24 read past the header, so the coffee's postings joined the transaction above, or refused the line and every posting under it, and the scan then dropped both: a balance stock passed failed. The engine is handed the directive the line is in as spaces and the declaration from the line's start (`withDeclarationsRecovered`), and the directive read is checked as any dated directive is, so its own errors drop it; stock's error on the line is reported in the words the posting, key or tags scan has for it, each token its lexer refuses before the declaration too, and an error above it that the scan left to the engine (a tags line with more on it, a currency after a posting's units) is reported, since the engine is handed that line blank. The include, plugin and option scans read the same (`extractIncludeTargets`, `scanDirectives`, `beancount-options.ts`), and an entry so read has no block of its own to edit (`source-slice-resolver.ts`). Not read: an indented line after an earlier error in the same directive, where stock's parser is still recovering and a date and a flag after a metadata key or in a cost start a declaration (`{5 USD,` then `  due: 2026-08-31 * "y"`); an indented line under no dated directive (below a statement, or first in the file); the stray indented lines under a recovered statement, and a posting under a recovered `open` or `balance`, which the engine refuses line by line where stock reports one `unexpected INDENT` or `unexpected ACCOUNT, expecting end of file or EOL or KEY`; and, as for w31-routine/287, a recovered directive's same-day order against entries of another kind and the place of a booking error on it | `syntax error, unexpected DATE, expecting end of file or EOL or ATAT or AT` (`… expecting end of file or EOL`, `… or TAG or LINK`, `… or KEY`, `… RCURL or COMMA`, `… ACCOUNT`), `syntax error, unexpected PUSHTAG, …`, `Invalid token: 'junk'`                                                                                                                                         | `tag-lines.ts`, `parseable-files.ts`, `stock-syntax-errors.ts`, `file-map-loader.ts`                                                      |
| `P0012`                            | a token after a transaction's flag that the engine reads past (w31-routine/274): a second flag, `txn`, a lone `#`, a capital or a date, spaced or written against the flag (`2026-02-01 ** "Cafe" "Latte"`, `!*`, `* !`, `*!`, `* %`, `txn *`, `* txn`, `*txn`, `* #`, `* X`, `* 2026-01-01`), and any other token after the header's strings or a `\|` that the engine reads past (`* "Cafe" % "Latte"`, the `%` read as a comment), at the token; stock's lexer reads the flag as a token of its own, so a space after it is not needed. The engine booked each as a `*` (or `!`) transaction. Where the engine refuses the token itself (`* 5`, `* Assets:Cash`, `* "Cafe" # "Latte"`, `* "Cafe" "Latte" !`), its error stands. `M "Cafe"`, `*"Cafe"` and `* "Cafe" "Latte"#t` stay clean. A token where the flag goes that starts no entry, directive or statement (`2026-02-01 @ "Cafe"`, `~`, `{`, `5`, `#tag`, `Ptxn`, `'M`) is stock's one error, `syntax error, unexpected AT` with no list or its lexer's, where the engine said `parse error: unexpected input` on the header and each line below it; straight below a directive stock refused, its parser drops it without a word. A token written against the date is read the same way (w31-routine/337): a bank export pasted below a ledger (`2026-08-30,COFFEE SHOP 0,-1.50` row after row) is `syntax error, unexpected COMMA` on its first row alone, as stock's parser is quiet on each row straight after another, and nothing at all below a header its lexer refuses (`Date,Description,Amount`), where the engine reported every row. A date with nothing after it but a comment is read so too, though where stock is heard the engine's error on the line stands (stock's `unexpected EOL` is on the line below). A statement keyword after a date (`2026-02-01 option …`) keeps the engine's errors. Every dated directive this scan finds stock's parser drops, at a syntax error or a lexer error, the engine reading it clean or not, is handed to the engine blank (`directivesStockDrops`, `withoutDirectivesStockDrops` in `ledgerFromFiles`), as w31-routine/255 hands it each directive it refused a line of: the note's `**`, `\|` after the tags, `Expenses:Food:`, `5.00 USD,`, `{1 USD}}`, `ref: (1` and `P*`, and a flagless header, `.50`, `USD.`, `USD-`, `5.00 TRUE` or `close Assets:Cash USD`, which booked before, now leave every balance, BQL, the journal and the write previews. Stock reports nothing more of such a directive but its lexer's errors, so the engine's parse errors on its later lines give way. `verify:rustledger` (`scripts/header-flag-tokens.ts`) fails once the raw engine refuses `**` or `Expenses:Food:` itself                                                                                                                                                                                                                                                                                                             | `syntax error, unexpected ASTERISK, expecting end of file or EOL or TAG or LINK` (`FLAG`, `TXN`, `HASH`, `CAPITAL`, `DATE`), `syntax error, unexpected AT`                                                                                                                                                                                                                              | `stock-syntax-errors.ts`, `parse-refused-directives.ts`, `engine.ts`                                                                      |
| `E7002`                            | an `option "booking_method"` value that is no `Booking` name (`"fifo"`, `"Lifo"`, `"average"`, `"BOGUS"`, `""`), at its line, in any file the entry point loads (w31-routine/246). Stock keeps the method the options above it set, STRICT by default, so an ambiguous `{}` sale is refused; the engine applied the name in any case and booked it FIFO, LIFO, HIFO or at the average cost, and read `BOGUS` as STRICT after `FIFO`. The engine is handed the option as stock applies it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `Error for option 'booking_method': 'fifo'` (the value as Python's `repr` writes it)                                                                                                                                                                                                                                                                                                    | `stock-booking-methods.ts`, `parseable-files.ts`                                                                                          |
| `E7001`, `E7002`, `E7004`, `E7005` | an `option` line in an included file that stock's `Builder.option` refuses, at its line, in every file the entry point loads (w31-routine/335): an unknown name (`"bogus_option"`, `"experiment_explicit_tolerances"`, `"Title"`), a read-only one (`filename`, `plugin`), a value its converter refuses (`inferred_tolerance_default` and `display_precision` other than `<currency>:<number>`, a `tolerance_multiplier` that is no Python `Decimal`, a `plugin_processing_mode` other than `raw` or `default`) and a deprecated name (`inferred_tolerance_multiplier`, which is then converted as `tolerance_multiplier`, `allow_pipe_separator`, `allow_deprecated_none_for_tags_and_links`). Stock checks each file's option lines with that file's own `Builder`, though it applies none of them beyond the file; the engine is handed an included file without them (`neutralizeIncludedOptionsAndPlugins`), so it checked none and each read clean. A `name_*`, leaf or `booking_method` value and text after the value are the w31-routine/251, w31-routine/246 and w31-routine/184 rows'. The entry point's option lines are the engine's own errors, which differ from stock's in a few rarely written names: `long_string_maxlines "abc"`, `commodities`, `dcontext`, `input_hash`, `include`, `allow_deprecated_none_for_tags_and_links` and a `tolerance_multiplier` of `""`, `"Infinity"` or `" 0.5 "` are errors there that stock does not raise (stock loads an `include` option's file, and applies those multipliers), `plugin` is a deprecation there, and `experiment_explicit_tolerances` is clean. Not read: an indented `option` or `plugin` line in an included file, which stock also reports as `syntax error, unexpected INDENT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `Invalid option: 'bogus_option'`, `Option 'filename' may not be set`, `Error for option 'inferred_tolerance_default': Invalid value 'USD'`, `Error for option 'tolerance_multiplier': Impossible to create Decimal instance from abc: [<class 'decimal.ConversionSyntax'>]`, `Renamed to 'tolerance_multiplier'.`, `Allowing pipe separator temporarily; this will go away eventually.` | `included-option-errors.ts`, `plugins/collect-plugins.ts`                                                                                 |
| `P0025`                            | an `open`'s quoted booking method that is no `Booking` name (`open Assets:Broker "fifo"`, `"FIFIO"`, `" FIFO"`), at the `open`'s line (w31-routine/246). Stock opens the account with the method the file's options set above it, with its currencies and metadata; the engine dropped the `open`, so each posting, `balance` and `close` on the account read `was never opened` and its currencies went unchecked, and it refused `""`, which stock reads as no method. The engine is handed the `open` as stock reads it. An `open` stock's parser drops for a syntax error (`open Assets:Broker USD, "fifo"`) reports neither this nor the engine's refusal. An `open` in an included file takes the method that file's own options set, as in stock, though no other option there counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `Invalid booking method: fifo`                                                                                                                                                                                                                                                                                                                                                          | `stock-booking-methods.ts`, `parseable-files.ts`, `plugins/strip.ts`                                                                      |
| `TOLERANCE`                        | a currency before a balance tolerance's `~` (`balance Assets:Cash 49.75 USD ~ 0.05 USD`, where the grammar wants `49.75 ~ 0.05 USD`), on the `balance` line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `syntax error, unexpected TILDE, expecting end of file or EOL`                                                                                                                                                                                                                                                                                                                          | `balance-tolerance-syntax.ts`                                                                                                             |
| `ZERO_UNITS_AT_COST`               | a posting of zero units at a cost with a number (`0 VTI {5 USD}`, `0.00 VTI {0 USD}`), on the posting's line; `0 VTI {}`, a date or a label alone, and `0 EUR @ 1.1 USD` stay clean, as in stock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `Amount is zero: "0 VTI"`                                                                                                                                                                                                                                                                                                                                                               | `zero-units-at-cost.ts`                                                                                                                   |
| `BOOK`                             | units left out at a cost with no per-unit number (`QAR {{55 USD}}`, `QAR {0 # 500 USD}`, `QAR {0 USD}`), on the posting's line, in place of the engine's refusal on the transaction's; the transaction stays not booked (w31-routine/218)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `Cannot infer per-unit cost only from total`                                                                                                                                                                                                                                                                                                                                            | `zero-units-at-cost.ts`                                                                                                                   |
| `PRICE_AT_COST`                    | an `@` or `@@` price that leaves its number out on a posting with a cost spec (`-5 QAR {10.00 USD} @ USD`, `5 QAR {10.00 USD} @ USD`, `{{50.00 USD}} @@ USD`, `{} @ USD`, a bare `@`), on the posting's line, which the engine books with no price; the posting stays booked, as in stock. `100.00 EUR @ USD` stays clean, filled to `1.20 USD` as in stock, a `@@` price beside units left out stays clean but for stock's parser error, which drops the price, and a transaction the engine did not book keeps its own error alone (w31-routine/219). Where the group leaves a second number out too (a blank leg, units left out, a second such price), stock's `Too many missing numbers` stands in its place (w31-routine/220, the `BOOK` row below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `Cannot infer price for postings with units held at cost`                                                                                                                                                                                                                                                                                                                               | `price-at-cost.ts`                                                                                                                        |
| `E3001`                            | a total price or total cost whose per-unit figure does not end within 28 digits, weighed as stock weighs it (`3 EUR @@ 100 USD` or `3 QAV {{100 USD}}` against `-100 USD`, and a sale at cost from such a lot), on the transaction's line; under `infer_tolerance_from_cost`, a total price that widens its currency by its per-unit price (`10.5 EUR @@ 21 USD` against `-20.7 USD`), and a sale that takes a whole lot, which stock books at the lot's units where the engine keeps the written ones (`-6.0 QAY {}` from a `6 QAY {465 USD}` lot against `2789.6 USD`; w31-routine/231, below). Since 0.25 the engine itself caps a cost's share at 0.5 (w31-routine/230) and reads a `*` `inferred_tolerance_default` as stock's fallback (w31-routine/229), so neither is weighed again here (w6/m14). `3 EUR @@ 100.00 USD` against `-100.00 USD`, `7 EUR @@ 1000 USD` against `-1000 USD`, an elided leg, the same totals under `*:0.001`, the typo under `USD:0.01`, and `10.7 QAX {101 USD} @ 110 USD` against `-1081.3 USD` (a capped cost and a capped price, 0.5 + 0.5) stay clean, as in stock, and the engine's own imbalance on `-6 QAY {}` from a `6.0` lot against `2789.6 USD` is withdrawn, as stock books it `-6.0`; beside such a sale, an elided leg is weighed at the number stock fills it with (`-2.00 QAY {} @ 240.31 USD` from a `2` lot against `480.62 USD` and an elided gains leg is refused `-0.38`, w31-routine/232), and beside a filled leg, a sale from a lot whose cost runs to 28 digits is weighed as stock rounds each product, so the engine's imbalance its 28th digit tips past the tolerance is withdrawn (`-10.70 QAY {} @ 683.37 USD` over a `4.2 QAY {{911 USD}}` lot, the fees leg filled `-1444.4`, w31-routine/234)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `Transaction does not balance: (-0.00000000000000000000000001 USD)`, given in the engine's words (`… residual -0.00000000000000000000000001 USD`) so a write is refused `UNBALANCED`                                                                                                                                                                                                    | `total-rounding.ts`                                                                                                                       |
| `DUPLICATE_BALANCE`                | a second `balance` for one account, currency and day whose amount differs from the first one's, though each passes on its own tolerance (`balance Assets:Cash 100.0 USD` and `balance Assets:Cash 100.04 USD`), on each later one: the day's balances sort by line alone, then by stock's load order, and `check_drained`'s zero balance after a close (on the close's line) and `check_closing`'s (first) count, raw mode too. `100` and `100.00` stay clean; the tolerances are not compared                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `Duplicate balance assertion with different amounts`                                                                                                                                                                                                                                                                                                                                    | `duplicate-balances.ts`                                                                                                                   |
| `BOOK`                             | a cost spec with no currency (`-3 QAS {}`, `{10}`, `{2026-02-01}`) that neither its price nor the transaction's one other currency settles, in an account whose lots before the transaction are in no cost currency or in more than one (a sale against a USD and a EUR leg from lots in both; two `{10}` and `{12}` buys against one USD leg), once per such posting, on its line. The transaction is left out of every balance, BQL and the pads, as stock leaves it out. `{} @ 25 USD`, a sale against legs in one currency, and one from lots in one cost currency stay clean                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `Failed to categorize posting 1`                                                                                                                                                                                                                                                                                                                                                        | `cost-currency.ts`                                                                                                                        |
| `BOOK`                             | a posting with a cost or a price and no units currency (`Assets:Euro  @ 1.10 USD`, `Assets:Broker  {110.00 USD}`, a number alone, `100 @ 1.10 USD`) whose account holds no currency or more than one before the transaction, at cost or not (nothing yet, nothing but a pad's, which stock adds after it books, a position sold out, EUR beside GBP), once per such posting, on its line, after a second auto posting's error; a posting whose cost stock could not categorize gets that error alone. The transaction is left out of every balance, BQL and the pads, as stock leaves it out. Where the account holds one currency, the posting books in it (w31-routine/245, below). A `@@` price with no units (stock's parser drops it) and a currency written in stay as they were                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `Could not resolve units currency`                                                                                                                                                                                                                                                                                                                                                      | `cost-currency.ts`                                                                                                                        |
| `BOOK`                             | a posting at cost into an account not opened `"NONE"` that holds the currency without a cost, of the other sign, and no lot of that sign (after `6 QAV {30 USD}` and a sale written without its cost, `-2 QAV @ 25 USD`, a buy `1 QAV {10 USD}`; the cover `3 QAV {20 USD}` of a short sale written that way), when no lot matches the spec, on the transaction's line. A match is refused too under FIFO, LIFO and HIFO, under STRICT when two lots match or the one lot holds fewer units, and under AVERAGE. The transaction is left out of every balance, BQL, the pads and `implicit_prices`, as stock leaves it out (below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})`, `Not enough lots to reduce "1 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}`, `Ambiguous matches for "1 QAV {}": …`, `AVERAGE method is not supported`                                                                                                                                         | `uncosted-reductions.ts`                                                                                                                  |
| `BOOK`                             | a second posting with no amount, currency or price (an auto posting) in one transaction, whatever its currencies (`100.00 EUR` and `20.00 USD` against two blank card legs, which the engine booked against one currency's residual each; `10 USD` against two blank legs), once, on the last auto posting's line, in place of the engine's `E3002` on the transaction's line and its `BOOK` error for the same entry. The transaction is left out of every balance, BQL, the pads, `implicit_prices` and the lots a later sale takes, as stock leaves it out (below). A lone blank posting stays clean (below), a posting with a currency and no number beside a blank one is the next row's, and a transaction its date, narration, accounts and written units cannot tell from a twin keeps the engine's errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `You may not have more than one auto-posting per currency`                                                                                                                                                                                                                                                                                                                              | `auto-postings.ts`                                                                                                                        |
| `BOOK`                             | a currency group with two numbers left out: a posting with a currency and no number (`Assets:Bank  USD`, `USD @ 1.10 EUR` in the EUR group) beside the one blank posting, which joins every group, or beside another such posting in its group (`12 USD` against `Assets:Bank  USD` and a blank cash leg; a bank and a card leg both `USD`), and a price with no number at a cost (`5 QAX {10 USD} @ USD`) beside either, units left out at a cost or a second such price (w31-routine/220), once per such group, in the order their first postings come, on the group's first posting that leaves its number out, in place of the engine's `E3002` on the transaction's line and its `BOOK` error for the same entry. With no other group, the transaction is booked none of: it is left out of every balance, BQL, the pads, `implicit_prices` and the lots a later sale takes, as stock leaves it out, but keeps its entry, as stock does. Otherwise it keeps its other groups (below). One posting with a currency and no number and no blank one is filled, as in stock; a price and no units, a price that leaves its number out without a cost, a cost that leaves its number out where the group leaves one other number out (a buy leaves it out, a sale does not, and the text does not tell them apart), a sale the engine could not match in the group, a currency stock infers, and a twin its text cannot tell apart keep the engine's errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `Too many missing numbers for currency group 'USD'`                                                                                                                                                                                                                                                                                                                                     | `auto-postings.ts`                                                                                                                        |
| `PAD_AT_COST`                      | a `pad` that fills a balance in a currency the account or a child account holds at cost (5 QAV bought at `{10 USD}`, then `pad` and `balance … 7 QAV`), once per lot in that currency, on the balance. The padding stays, without a cost, as in stock; the inventory is the account's and its children's just before the balance, in stock's order, earlier padding included. A balance in a currency held without cost stays clean, and raw mode pads nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `Attempt to pad an entry with cost for balance: (5 QAV {10 USD, 2026-02-01}, 5 QAV {20 USD, 2026-02-02})`                                                                                                                                                                                                                                                                               | `pad-at-cost.ts`                                                                                                                          |

The table lists these rules only. Other files that `engine.ts` calls
reconcile what Beancount's booking (a sale from an AVERAGE position), its
plugins (`noduplicates`, `coherent_cost`, `sellgains` and others) and its other
pad checks refuse where the engine does not, and those are not listed here.
The plugin checks read the booked stream as stock's plugins do, so they skip
every transaction the ledger refuses (below).

A second `open` or `close` of an account (the engine's `E1002` and `E1003`) and
a transaction `noduplicates` refuses sit on the copy stock flags: the later one
by date, then line, then stock's load order (breadth first), whatever its file
(w31-routine/374, `repeated-opens-closes.ts`, `noduplicates.ts`). The engine flagged
the copy it loads later, so with one day's copies in two files the error
pointed at another copy than `bean-check` whenever the included file's sat on
a lower line, and lines written above the earlier copy moved it between files.
The wording stays the engine's. Checked against stock 3.2.3 on 540 random
ledgers with one day's copies in two to four files (nested includes, ties on
one line, two days), each before and after a write of 1 to 40 comment lines:
every duplicate `open`, `close`, transaction, `commodity` and `note` error sits
where stock's does, where 310 of 600 `open`, `close` and transaction checks
differed before, and 5 `commodity` checks with copies on one line of two
files that stock loads in another order than the engine. `yarn verify:rustledger` (`scripts/cross-file-duplicates.ts`)
pins stock's places and the write gate's verdict.

A transaction that failed to book moves no pad and no balance, as in stock,
which books before its pad plugin and its balance checks run (w31-routine/195).
The engine's balance and unused-pad errors leave it out, but its padding counts
it. When one posts to a padded account, or to one below it, the entries are
written out without the refused ones and the padding is taken from a second run
over that (`postsToPadded`, `expandTransformedPads`); every error stays the
first run's, on its line. On a ledger of 37,000 transactions that parse takes
about 640 ms instead of 280 ms; any other ledger is parsed once.
`scripts/kept-behaviour.ts` pins stock's padding, balances and errors.
With a handled Fava plugin the checks that follow the plugins run again, over
the booked entries it leaves. An error of booking, and any other on a
transaction that is not booked, stays the first run's, on its line
(w23-routine/541).

Those checks read a copy of the entries, in which each weighs what it weighed
when it was booked (w23-routine/544). The engine divides a total cost or price
by the units and cuts the quotient to 28 digits, so `7 ACME {{200 USD}}` written
back per unit was `-1E-26 USD` off, and whole amounts allow no residue: a right
purchase was listed as unbalanced and could not be saved. The copy states the
total instead. The engine hands over a cost's total, and a `@@` price only as
the quotient, so that total is the product rounded by no more than the
quotient's last digit. A `@` price written out to 28 digits looks the same, and
a residue that size on it is not reported beside a plugin. BQL's copy keeps the
cost per unit, by which it tells lots apart.

A posting to an account before its `open`, or to one never opened, moves the
pads and the balances as in stock, which reads every posting and reports the
inactive account only in `validate_active_accounts` (w31-routine/343). The engine
sized a pad from the postings after the padded account's (or a child's) last
`open` and from none of an account never opened, and its balance checks
skipped a never-opened account, left one out of its parent's subtree and
skipped a pad whose source is one; every report sums the postings, so a wallet
padded to `balance … 990.00 USD` read 1,990.00 USD and the balance passed.
Since 0.25 the engine pads and checks from every posting, as stock does, and
the second run on a source with its opens moved is gone (w6/m14).
`yarn verify:rustledger` (`scripts/pre-open-pads.ts`) pins stock's padding,
balances and balance errors for each shape.

Nor does any of stock's checking plugins read it, since they run after booking
too (w31-routine/204). `onecommodity`, `nounused`, `leafonly`, `coherent_cost`,
`check_commodity` and `sellgains` skip every transaction the ledger refuses:
one the engine failed to book (a sale larger than the lots, a failed
interpolation), and one refused for `AVERAGE`, a cost currency or a position
held without a cost (below). So a sale of a ticker the account never held adds
no `More than one currency`, an account only a refused sale names is reported
`Unused account`, and a refused sale from a parent account adds no `Non-leaf
account`. `onecommodity` places its error on the last entry that holds the
account as booked: a refused transaction holds nothing there, and neither does
an elided posting stock drops for a zero residual. A transaction that shares
its date and narration with one the engine failed is told apart from it as the
balances tell it (`book-errors.ts`, below). Checked against stock 3.2.3 on 1,000
random ledgers that declare these plugins and 1,850 ledgers of earlier corpora:
the plugin errors of 432 more match stock's, none that matched differs, and the
balances, BQL and prices are unchanged. Of the 5 still off, 4 declared a check
twice, before and after `close_tree` or `check_drained`, an older difference
(w31-routine/205, below), and 1 is such a twin. `yarn verify:rustledger`
(`scripts/plugins-over-refused.ts`) pins stock's errors and a write preview's
new ones for each plugin over a refused sale, and the place of an error beside
an elided posting.

The engine names the transaction a booking error is about by its date and
narration alone. When more transactions share them than errors name them, the
one the error is about is the twin the engine left unbooked as the error says:
a posting to the account it names with no lot or no units, or, for an error
that names no account, any such posting; a twin the ledger refused itself is
not one (`pairBookErrors`, w31-routine/315). Its error is placed on its line, every
balance, BQL and the checking plugins leave it out, and a write that adds or
removes a valid twin adds no error. Twins the engine left alike stay counted.
The stream does not place an error among twins in two files, since the
engine's order of them and stock's differ; the twins' text does, for a failed
reduction (`No matching lot`, `Ambiguous lot match`, `Not enough units`): the
one twin that writes a posting to the account the error names, in the
commodity it names or of the units it asks for, is it (`mayBeAbout`). So a
wallet count in an included file that fails beside a same-day sale in the main
file with the same empty narration, and every sale it sets off, opens on its
line, as `bean-check` reports it. A twin whose posting to that account leaves
its number or currency out may be it too, and the error then keeps no place.
Twins exactly as many as their errors all failed, one error each, and are
paired in order within one file. Across files that order is not the engine's,
so each error the text places goes there first and the rest pair in order with
the twins left, when as many are left; otherwise those stay unplaced. Two
failing twins in two files, a wallet count and a sale of shares not held, so
open on their own lines rather than each other's.
A write check matches an error with no file
to the same message in any file, so a place gained or lost is not a new error.
Against stock 3.2.3 on 600 random ledgers of same-day buys, sales, transfers
and coffees under FIFO, LIFO, HIFO, STRICT and NONE, the units by account and
the error lines of all 600 match, an engine interpolation error on its
transaction's first line where stock names the posting's aside; 357 differed
before.
`yarn verify:rustledger` (`scripts/same-day-twins.ts`) pins stock's answers.

Each check also reads the stream as it stands at its place among the plugins
(w31-routine/205). Stock runs them in the order declared, a bundle's in its own
(`pedantic` drains last), each over what the ones before it left; the engine
runs them all before any check is reconciled. So a check declared before
`close_tree` reads the parent close it drops and none of the closes it adds,
one before `check_drained` none of its zero balances, and one declared on both
sides reports what each run reads (`check-runs.ts`). That moves four checks:
`nounused` reports a child only close_tree closes in its earlier run alone,
`leafonly` a parent close_tree drops before it and a non-leaf child it closes
after it, `onecommodity` counts a currency only the open names once drained and
places the error on the close, where the balance sorts, and `noduplicates`
reports a written `0` balance the day after a close as a repeat of the drained
one. The balances are stock's, made again from the booked stream: the engine's
`check_drained` also drains a currency only a balance names, and a second run
drains again. A balance drained after a close close_tree made has no line, as
in stock. Checked against stock 3.2.3 on 1,200 random ledgers that declare
these checks around the two plugins and 1,569 ledgers of earlier corpora: the
plugin errors of 87 more match stock's (4 of them declare each plugin once),
none that matched differs, and no other error changes. Each stream is worked
out once per parse: a 20,000-transaction ledger that declares `pedantic`,
`close_tree` and two checks parses in about 740 ms, against 725 ms before.
`yarn verify:rustledger` (`scripts/plugin-order.ts`) pins stock's errors and a
write preview's new ones for each of the four.

`auto_accounts`, or `auto`, opens each account the source does not open on the
first directive that names it, of any kind, as stock's does (w31-routine/309,
`auto-accounts.ts`). The engine opens it on its first posting, balance or pad,
so a `note`, `document` or `close` dated earlier read `Account … used on … but
not opened until …`, and a write that added such a note was refused. The open
now moves to that first use and leads its day, and the engine's errors there
are dropped; a close `close_tree` adds is no use, as stock's plugin never sees
it. A close dated before the account's first posting closes it from then, so
each transaction that posts to it after is `Posting to inactive account` and a
pad after it `Invalid reference to inactive account`, as stock reports them.
An account the source opens keeps its `open`, and a note before it stays an
error. The engine read each close before its own open as a close of an
account never opened, so once that error was dropped a second close read
clean, where stock reports `Duplicate close directive` (w31-routine/366). Each close
of such an account after its first, by date and then line, is now `Account …
already closed` at its line, the engine's words for one of its own accounts;
a close the engine already reports keeps its one error. Against stock 3.2.3
on 1,500 random `auto_accounts` ledgers of repeated closes, the error lines
matched on 950 and now on 1,280, and none that matched differs. `yarn
verify:rustledger` (`scripts/auto-accounts-first-use.ts`) pins stock's errors,
the open's date, a preview that adds such a note, and one that closes the
account again.

Stock books before any plugin runs, so its `auto_accounts` reads no posting of
a transaction it refuses before booking or fails to book (w31-routine/325,
`withoutUnreadAutoOpens`). The engine's opens every account such a
transaction names, on its date: the accounts list carried accounts stock does
not have, `nounused` reported each, `leafonly` blamed a valid entry's parent,
and a close before the entry raised `Posting to inactive account` on it. Before
the checking plugins run, each account the source does not open that the
engine opened on such a transaction's date, and that a posting of that day's
text names, now opens on the first directive stock's plugin reads it in, or
not at all, and `close_tree`'s closes of one no longer opened go with it. No
close check reads a posting of such a transaction. Against stock 3.2.3 on 500
random `auto_accounts` ledgers, the opens matched on 139 and now on all 500,
the error lines on 306 and now on 494, and none that matched differs. `yarn
verify:rustledger` (`scripts/auto-accounts-refused.ts`) pins the MCP QA repro
through the services and the raw engine's extra opens.

`currency_accounts` opens each `<base>:<CURRENCY>` account it books a leg to
on the ledger's earliest date, as stock's does. rustledger 0.24's checks read
a `balance`, `note`, `close`, `pad` or `document` naming one against the opens
the source writes, so each read `… was never opened`, a write that added one
was refused, and a pad into or out of one was skipped (w31-routine/313). Since
0.25 the engine's checks read them as stock does, and the rule that dropped
those errors and checked those closes is gone (w6/m14). Two differences remain:
stock writes each currency's leg after that currency's postings, where the
engine appends them all, and stock marks each transaction it rewrites
`currency_accounts_processed: TRUE`, which the engine leaves out. `yarn
verify:rustledger` (`scripts/currency-account-directives.ts`) pins stock's
errors for each directive, BQL's padded balance, and a preview that adds a
balance, note and close.

An entry names each account that is not open on its date once, as stock's
`validate_active_accounts` reads an entry's accounts as a set (w31-routine/338,
`inactive-account-errors.ts`). The engine checks each posting, so a
transaction that posted to an unopened or closed account twice read `Account …
was never opened` or `Posting to inactive account …` twice on its line, every
error count carried the copy, a write preview listed it twice, and a write
that only changed how many times one transaction names such an account was
refused, or one that moved a posting to another transaction let through. The
engine's errors are kept once per code, line and account where each entry still
has a line of its own: over the source, and over a plugin's transformed stream
before its lines are read back, so each copy `amortize_over` makes keeps its
error, as stock reports one for each. An amount and an interpolated posting
before the open are one error. A close the engine does not check
(`postingsAfterCloses`) raises one per account too. Against stock 3.2.3 on 500
random ledgers of opens, closes, `close_tree` and repeated postings, the
accounts and lines of these errors matched on 112 and now on 315, and none that
matched differs; the rest differ only where a close names an account never
opened. `yarn verify:rustledger` (`scripts/inactive-account-errors.ts`) pins
the MCP QA repro, the controls, `amortize_over`'s copies and both previews.

An account opened again after its close is active from that open until its next
close, as stock's `validate_active_accounts` reads it, with a day's opens before
its other entries and its closes after them (w31-routine/454, w23-routine/538,
`active-accounts.ts`). The engine keeps the first open and the first close, so
each later posting read `Posting to inactive account`, a pad `Pad target account
… is inactive`, and a write that posted to the account was refused
`VALIDATION_FAILED` on MCP, REST and GraphQL. Those errors are dropped where the
account is active, by the account and day they name. The second open keeps its
error (`Account … is already open`), as do a posting between the close and that
open and one after the next close, which names the first close. Only a ledger
with a second open of an account is looked at, without another engine run.
Against stock 3.2.3 on 4,500 random ledgers of opens, closes, postings, pads,
balances and notes, 4,330 of which open an account twice, the lines of these
errors matched on 3,073 and now on 4,487; the rest differ only in where a close
that `close_tree` adds is placed. `scripts/kept-behaviour.ts` pins stock's lines
and what a write adds.

A blank posting stock drops because its transaction already balances is no
use of its account (w31-routine/356, `withoutDroppedBlankPostingErrors` in
`inactive-account-errors.ts`). Stock fills a blank posting from its currency
group's residual and drops it where the residual is zero, so a tip leg left
blank beside two legs that balance names no account in the booked entry, and
bean-check and Fava 1.31 read it clean. The booked stream already left the
posting out, but the engine's account checks read the transaction as written:
its account read never opened, closed or not yet opened, and a write that
added such a leg previewed `valid: false` and was refused on MCP, REST and
GraphQL. Such an error now goes where every line of the entry that names the
account is a blank posting and the entry booked without a posting to it. An
entry that failed to book keeps it, as does a blank posting stock fills in
another currency group, a posting with an amount to the account, and an entry
whose date and narration more or fewer blocks than transactions share. Under
`auto_accounts`, the engine's open of an account only such postings name goes
too, or moves to the first posting stock keeps (`withoutUnreadAutoOpens`).
Against stock 3.2.3 on 600 random ledgers of blank legs in each account state,
the error lines and opens differed on 228 and now on 39, all of them a failed
sale that still names its accounts, a balance stock reports twice, or
`leafonly`'s unplaced error; none that matched differs. `yarn verify:rustledger`
(`scripts/dropped-blank-postings.ts`) pins the repro's preview, the four
account states and the controls through the services.

`addLedgerEntries`' structured precheck (`transaction-balance.ts`) leaves such
a leg to the parse as well (w31-routine/456). It refused one blank posting with
no residual left to fill `BAD_USER_INPUT` "transaction already balances", so
on MCP, REST and GraphQL the preview, which skips the precheck, said `valid:
true` and the commit was refused. The entry is now written as sent, the blank
leg included, and booked as stock books it: two blank postings are still
refused, and an imbalance with none is still `UNBALANCED`.

The snapshot leaves out each close `close_tree` drops (w31-routine/310,
`withoutDroppedCloses` in `generated-closes.ts`). Stock keeps a written close
only of an account it sees opened when it runs, which its docstring shows with
`close Assets:Brokerage` over opened children, and closes only those children.
The engine kept the parent's close, so the account lists (`status=closed`
too), attributes, entry counts and journal named an account nothing opened,
and a ledger near its directive limit was charged for it. The closes leave the
stream once every check has read it, so a check declared before `close_tree`
still reads the parent's close (w31-routine/205); BQL reads the snapshot's stream for
such a ledger (`closeTreeDropsCloses`), so `#accounts` and `#entries` leave it
out too. Declared after `close_tree`, `auto_accounts` never sees that close and
opens no account on it, and a second close of the parent is no error. Against
stock 3.2.3 on 600 random `close_tree` ledgers, the opens, closes and notes
differed on 340 and now on 8, BQL's `#accounts` on 372 and now on 54, and only
errors bean-check does not report went (30). `yarn verify:rustledger`
(`scripts/close-tree-dropped-closes.ts`) pins each read over the docstring's
ledger.

Two leftovers of that rule follow stock too (w31-routine/311). Stock's
`check_drained` runs over the entries the plugins before it left, so declared
after `close_tree` it never sees a close `close_tree` dropped, a parent's or a
child's, and writes no zero balance there; the engine's drains it whatever
the order, and once per run. Those balances leave the stream with the
engine's failure of each (`drainsOfDroppedCloses` in `check-runs.ts`,
`withoutDroppedCloseDrains` in `check-drained.ts`), so the journal, entry
counts and BQL list no balance check on an account the ledger never opened,
and money left in it is no error; declared before `close_tree`, the run's
balance stays, as in stock. `auto_accounts` declared after `close_tree` reads
none of them as a use. And declared after `auto_accounts`, `close_tree` sees
every account it opened, so it closes a child only a note or document names
with its parent; the engine's closes only the accounts its own run opened.
The snapshot adds that close after the parent's (`withTreeCloses` in
`auto-accounts.ts`), and BQL reads the snapshot's stream for such a ledger.
Against stock 3.2.3 on 1,400 random `close_tree` ledgers with `check_drained`,
`auto_accounts`, `auto`, `pedantic` and checks in random order, the opens,
closes and notes differed on 101 and now on none, BQL's `#entries` on 865 and
now on 618, and none that matched differs; the errors that went (100) are ones
bean-check does not report, and the 39 added are its `Unopened account … is
being closed`, on the parent's close line. The zero balances still off are the
engine's `check_drained` on a close stock keeps: a currency only a balance
names, or one posted only after the close. `yarn verify:rustledger`
(`scripts/close-tree-drains-and-notes.ts`) pins both over the live engine.

`check_drained`'s failures sit on the account's `close` line, in stock's
words (w31-routine/156). Declared beside `check_closing`, a failed `closing: TRUE`
balance on an account closed later went there too, as a second copy of
check_drained's error, though stock reports it at `<check_closing>:0`: the
engine words and places both plugins' balances alike (w31-routine/367). The two are
now told apart by figure: each balance fails with what the account and its
sub-accounts held at the end of the day before it, so walking an account's
marked postings and drained closes by date, check_closing's take their
failures, which keep the engine's words and no line, as without
`check_drained` (`closingBalances` in `check-drained.ts`). Of one day's,
which read alike, check_closing's is listed first, as stock's line 0 sorts.
Stock's `check_drained` skips a currency a balance on the close date
checks (w31-routine/158); a check_closing balance there counts only for a
`check_drained` declared after it, which sees it, and each run skips it, so
a second `check_drained` no longer leaves one of the engine's two drains on
the close line. Against stock 3.2.3 on 1,600 random ledgers that close
accounts with `closing` markers before, on and after the close, pads,
sub-accounts, `close_tree`, `pedantic` and either plugin order, the
`Balance failed` errors differed on 1,214 and now on 115. In 114 of those
the engine already gave a figure or count of its own; in the last, whose
pad names a closed sub-account, a stale engine failure the old rule happened
to drop now shows. `yarn verify:rustledger`
(`scripts/drained-and-attr-errors.ts`) pins stock's lines.

`sellgains` reads stock's figures where the engine's stream loses them
(w31-routine/207, `sell-gains.ts`). Stock infers the plugin's tolerance only from the
postings the ledger wrote: booking marks an interpolated one `__automatic__`
and `infer_tolerances` skips it. The stream marks none, so an elided gains leg
of `-69.625 USD` widened USD to 0.001, and a sale of 3 units `@@ 100 USD`
against `100 USD` read clean, on one lot or split across several, where stock
refuses `(99.99999999999999999999999999 USD) vs. (100 USD)`. The check reads
the transaction's lines for the postings that leave out an amount or a price's
number, and for each `@@` total, divided by the line's units to stock's 28
digits (the engine keeps 29 for one lot, and spells an exact quotient at
another exponent). It holds each product and sum to 28 digits, as `Decimal`
does, so `7 × 100/7` reads 100, and a currency's `inferred_tolerance_default`
raises the inferred tolerance, as in stock, where it used to count only when
nothing was inferred. Checked against stock 3.2.3 on 2,400 random ledgers of
`@` and `@@` sales over FIFO lots, with the gains, cash or fees leg elided or
none, under the tolerance options: the errors of 847 more match stock's. The
28 still off each read an amount the engine books otherwise: an elided cash or
fees leg of a `{}` sale, which the engine rounds or spells otherwise (see
"Booking: an elided posting's rounding"), or a sale's units `-5.0` where stock
books the lot's `-5`. Two of them matched
before only because the engine rounded an elided cash leg to a `*` default,
which widened the tolerance. `yarn verify:rustledger`
(`scripts/sell-gains-tolerance.ts`) pins stock's errors on the parse and a
write preview.

`pad-at-cost.ts` checks the padding the ledger keeps, so its errors follow
the ledger's padding. Checked against stock 3.2.3 on 3,000 random ledgers with
pads, balances, failed and `FIFO`, `LIFO` or `STRICT` sales and no
child-account balance: the padding and every account's balance match stock's.
Since 0.25 the engine sizes each pad as stock's pad plugin does, from the
padded account's subtree without other pads' padding, and a `balance` on a
child account fills or uses up its parent's `pad` (w6/m14). On 1,000 random
ledgers of pads, balances and transfers over a parent, two levels of children
and a sibling (224 with a child's balance after its parent's pad, 498 with a
pad whose source is in the padded subtree), the padding, the failed balances
and the unused pads match bean-check 3.2.3's (w31-routine/014). `yarn
verify:rustledger` pins two such sizing fixtures and two child-balance ones.

rustledger 0.24 checked balances in a pass of its own, which read pads
otherwise than the padding it booked and the ledger serves (w31-routine/273): it
closed a pad at the second balance in a currency it padded, went on padding
after an unused pad, twin pads or two pads on one account, and let a pad
filling one currency cover its account's balance in another (w21/705), so the
ledger was checked again without those pads and that run's balance verdicts
replaced the engine's (w21/675, w31-routine/014). Since 0.25 the engine's own
verdicts are stock's, and that run is gone (w6/m14). `pad-recheck.ts` still
reports each pad stock reports unused: one that padded nothing (w21/675), and
every twin but the one stock pads from, the later line whatever the file
(w31-routine/272, w31-routine/331); an `Unused Pad entry` the engine puts on a
pad whose padding is served is dropped. `yarn verify:rustledger`
(`scripts/pad-verdicts.ts`) pins stock's verdicts on the raw engine and the
service.

The engine books a zero-unit posting at cost as an empty lot (`0 VTI {5 USD,
2026-09-01}` in BQL) and raises only the sibling rule, `E4005` "Cost is
negative". Stock keeps that entry and its posting too, so the rule adds the
error and changes no figure. It reads the stream as booked before plugins run,
as stock checks it. Stock 3.2.3 stops with a `DivisionByZero` on a zero-unit
total cost (`0 VTI {{5 USD}}`); the ledger reports this error there, beside the
engine's own imbalance.

Stock divides a `@@` total price by `|units|` when it parses the posting and a
`{{…}}` total cost when it books it, each to 28 significant digits, then weighs
units × that figure; the engine weighs the total at face value. The rule
recomputes stock's residual and tolerance only where the two can differ, finds
the transaction's block by its accounts and amounts, and stays quiet where the
engine already reports an imbalance. An elided leg is not reweighed: stock
interpolates `-99.99999999999999999999999999 USD` where the engine books
`-100 USD`, so the transaction is clean on both, but a whole-number balance
assertion after it (`balance Assets:Cash -100 USD`) still passes on hosted
where stock fails it by `1E-26`. Structured `addLedgerEntries` weighs a
`totalPrice` the same way before it writes (`transaction-balance.ts`).

The engine keeps a negative price's sign, so `10 EUR @ -1.10 USD` weighed
-11.00 USD; it keeps a cost spec's first date, label and amount, and reads `{*}`
as an empty cost. Structured `addLedgerEntries` refuses a negative `price` or
`totalPrice` before it reads a file (`src/api/entries.ts`).

The engine reads `{{100 # 5 USD}}` as 100 per unit plus 5 in total, so
`10 QAXT {{100 # 5 USD}}` weighs 1005 USD where stock keeps only the 5 USD
total, and an elided cash leg moved 1000 USD more. It keeps a total price on a
posting with no units, which stock drops, and files a transaction under a tag
written after its first posting, which stock does not apply. The errors change
no figure: they keep each entry from counting as clean. Structured
`addLedgerEntries` refuses a `cost` whose currency differs from its `price` or
`totalPrice` before it reads a file. Stock prints a set of tags in hash order,
which changes from run to run; the error lists them as written. The engine
raises its own pipe error only when a file fails to parse, and then for some
pipes and not others, past `allow_pipe_separator` too, so the scan's errors
take its place. Stock reads that option per file, from its line on: an
included file gets no pass from the option in `main.bean`.

The engine books `Assets:Cash:` to `Assets:Cash`, so a balance assertion that
holds only with that posting counted passed, and reads the flagless header as a
`*` transaction. It would read `.50` as 50; `withLeadingZeros`
(`parseable-files.ts`) gives it its zero so the figure is right, and the error
is reported at exactly the dots it rewrites. The two syntax errors carry
stock's message and then what is wrong (`: the account "Assets:Cash:" ends with
a colon`); all three carry the engine's own parse-error code, so a write
refused for them says the text is not valid Beancount. Stock drops a directive
at its first syntax error, so the scan reports that one and none of the
directive's later errors (a repeated key, a posting error below the bad line, a
second commodity it would have been), and, like stock's parser, stays quiet
about a flagless header on the line straight after a failed directive. Checked
against stock 3.2.3 on 14,500 random ledgers and the 126 tracked ledger fixtures
with no difference. A tags line that holds more than tags (`#late Assets:Cash`)
and a token after a header's tags end the directive the same way. The engine
raises those itself, except a `|` after the tags, which the scan reports with
stock's message and what is wrong.

The engine books a currency named `QAB.` or `QAB-` (BQL reads `units(position)`
as `{"QAB.": "1"}`), where stock's lexer ends a currency at its last capital or
digit (`beancount/parser/lexer.l`), the rule the structured entries route
already applies (`entry-tokens.ts`). The scan finds the currency where stock's
lexer would start one: after whitespace, `{`, `,`, `@`, `~` or `)`, or a number
or an expression written against it (`1QAB.`, `10/4/QAB.`), never inside an
account or a tag (`#a-QAB.`). A `.`, `_` or `'` is the lexer's error wherever it
is, like a `.50`, and a `-` is the grammar's, with stock's expected tokens for
where the currency stands; the errors change no figure. Two neighboring refusals
are left alone: a keyword where a currency goes (`1 TRUE-`, stock's `unexpected
BOOL`), so a later error in that directive can still be reported, and a lone
capital that ends a file with no line break (`1 X`). Checked against stock
3.2.3's parser on 14,500 random ledgers, where it reported about 37,600 invalid
tokens besides the `.50` kind, 8,000 `unexpected MINUS` errors and 110 errors
after a `custom` amount's `-`, and on the 126 tracked ledger fixtures; those two
were the only differences.

The scan is syntactic and abstains on doubt: it reads one block's own lines (a
line inside a multi-line string is never a key), and a line that does not have a
rule's exact shape is left alone. It mirrors stock's quirks rather than
tightening them. A bare word after a currency list is the error, but
`open Assets:Stock STRICT` is a currency named STRICT. Stock checks only
transactions for a repeated key, and it records a repeat only when the second
value is not the same Python object as the first, so a repeated `TRUE`, a
repeated one-character string, an empty value or a repeated account name is
accepted, where a repeated `"ab"`, number, date or currency is the error; a
string with a backslash is left alone. Checked against stock 3.2.3 on 1,000
random cases and the repository's 120 ledger fixtures with no difference.

The posting rules (`posting-syntax-errors.ts`) read a posting line with stock's
lexer (a `1,000.00` number, a `2026/1/5` date, a comma inside a label) and its
posting grammar, and evaluate a price or cost expression (`@ (1-2.1) USD`) the
way Python's `Decimal` does, so each message prints the number stock prints. A
line stock refuses as a syntax error, or a label that spans lines, is left
alone. Checked against stock 3.2.3 on 1,800 random postings and the 126 tracked
ledger fixtures with no difference. The w31-routine/148 rules (cost and price
currencies, a per-unit cost in a total cost, a total price with no units, a late
tags line, a header's `|`) were checked against stock 3.2.3's parser on 14,000
random transactions, where it reported 21,257 errors, and on the same fixtures,
with no difference.

Stock books a posting with a cost and a price in two currencies as written.
Since 0.25 the engine refuses the line, so it reads the posting without its
price, and `mismatched-prices.ts` puts the price back for the journal and for
`implicit_prices`. No text the engine reads can hold that price, so BQL's
`price` column is null on such a posting, where stock shows it (w6/m14).

The tolerance rule (`balance-tolerance-syntax.ts`) reads a `balance` line that
starts with a date, in any spelling stock's lexer reads, and has a currency
straight before its `~`. The valid spelling has the `~` straight after the
number, so it never matches. Like the scan above, it skips a line inside a
multi-line string and a line Beancount skips. Since 0.25 the engine refuses the
misplaced spelling too; this error stands in for the engine's on that line, as
it names the spelling stock takes (`49.75 ~ 0.05 USD`).

`yarn verify:rustledger` pins each construct: it fails when the raw engine
starts to reject one, which is the cue to delete that rule. The unquoted
booking method is already a parse error in `@rustledger/wasm` 1.0.0-rc.18; the
duplicate commodity and metadata key still load there. Moving to that release
also changes the engine's API (`Ledger.fromFiles` becomes `ParsedLedger`), so it
is not a drop-in bump.

The write-side tools differ in the other direction: `appendLedgerText` is a line
classifier and refuses a `YYYY/MM/DD` date and a quoted string that spans lines,
which stock and `updateLedgerFiles` accept. It says so in the refusal's hint
(`backend-v2/docs/mcp.md`).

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
(`Assets:épargne`, `Expenses:食物`), and so does the check (`stock-account-names.ts`).

The structured writers (`addLedgerEntries`, `entry-tokens.ts`, and backend-v2's,
the dashboard's and the app's account fields) keep their narrower rule: a part
starts with a letter they read (`Lu`, `Lt`, `Lo`) or `0-9`. `yarn
verify:rustledger` (`verifyUnreadableAccountParts` and the account spellings in
its main body) fails if an engine bump cuts such an account again.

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
and `Expenses:1食物` load clean. The pinned engine starts a part at an
uppercase, titlecase or caseless letter (upstream keeps that on purpose,
rustledger#2908) and reports an unknown root only on its `open` (`E1005`), so
every other such line read clean (w31-routine/251).

The root options go the same way. Stock refuses a `name_*` value that is not a
capital followed by letters, digits or hyphens (`option "name_expenses" "支出"`,
`"ǅx"`, `"expenses"`) with `Error for option 'name_expenses': Invalid root
account name: '支出'`, and keeps the root it had. The engine applied any value,
so `支出:Food` read clean, `Expenses:Food` was its `E1005`, and the reports,
which keep `Expenses` as stock does, left `支出:Food` out of every statement
with no error. Stock refuses a leaf option value (`account_current_earnings`,
`account_previous_*`, `account_current_conversions`,
`account_unrealized_gains`, `account_rounding`) unless each of its parts
starts with an uppercase letter or a digit: `Error for option
'account_current_earnings': Invalid leaf account name: '收益'`. The engine
checks only the first part, its own way, and its error for `收益` was dropped
as one for a valid leaf.

So `parseableFiles` hands the engine a root option stock refuses as a blank
line (`stock-account-names.ts`), and the engine, the reports and
`getLedgerOptions` keep the same root. The check reports `E1005` `Invalid
account name: Expenses:食物` at each account stock refuses, at its column, once
per account as stock reports it: postings, `open`, `close`, `balance`, both
accounts of a `pad`, `note`, `document`, `custom` and metadata values, and a
`pushmeta` value. Where the engine's own `E1005` already names an account stock
refuses on its `open`, that one stands. The engine checks every `open` against the entry
point's roots, wherever the `open` and the option stand, so its `E1005` gives
way where the file's own roots at that line take the account (w31-routine/335): an
included file that renames a root for itself, one that keeps Beancount's root
where `main.bean` renames it, and an `open` above the entry point's own
`name_*` option; `yarn verify:rustledger` (`verifyIncludedFileOptions`) fails
once the raw engine reads an included file's roots itself. A root or leaf option stock refuses is `E7002` with
stock's message at the option's line, in place of the engine's leaf error.
Each file reads its own options, in order, as stock reads them: a root renamed
below a line does not apply to it, and an included file's `name_*` options
apply to its own lines alone. The entries stay, as in stock, and a write that
adds such a line is refused unless `allowInvalid`. Accounts are read as
stock's lexer reads them, outside strings and comments; one whose part starts
where the engine cannot start one is the error above, and one whose root the
engine cannot start is its own parse error. Every structured write refuses
such a name up front, with the rule in the message, instead of previewing an
invalid line (w31-routine/252): `addLedgerEntries` (`entry-tokens.ts` asks
`stockAccountProblem`: a root `is_valid_root` takes, and a first part that
starts with an uppercase letter or a digit), backend-v2's setup, receipt and
bank tools, and the dashboard's and app's Open Account. backend-v2's
`renameAccount` takes such a name as `from`, which is how a ledger gets rid of
it. `yarn verify:rustledger`
(`scripts/stock-account-names.ts`) pins the raw engine's reading; once it
reports these itself, drop the matching half of the file.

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

## Validation: a posting flag written against its account

Stock Beancount's lexer reads `!`, `*`, `&`, `?` and `%` as tokens of their
own, so `  !Assets:Cash  -5.00 USD` is a `!` posting, as `  ! Assets:Cash` is,
and loads clean in `bean-check`, `bea check` and Fava. 0.24 needed
a space after the flag. It refused the line with `parse error: unexpected
input` and dropped the posting, so the transaction read unbalanced and every
later `balance` on the account failed, on a ledger stock reads clean
(w31-routine/256). Since 0.25 the engine reads the flag as stock does, and is
handed the line as written (w6/m14). `#Assets:Cash` stays refused, since stock
reads `#Assets` as a tag. `yarn verify:rustledger`
(`scripts/flags-against-accounts.ts`) pins stock's answers.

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
rewrite (w31-routine/110). A calendar date stock refuses (`2026-13-05`,
`2026-02-30`) as a metadata, `custom` or cost value drops its directive, as in
stock (w31-routine/259, see the table above). `yarn verify:rustledger`
(`scripts/stock-dates.ts`) pins stock's answers.

## Validation: a division keeps the places stock gives it

Stock Beancount evaluates a number expression with Python's `Decimal`. An
exact quotient keeps the ideal exponent, the dividend's minus the divisor's,
or the fewest places that hold it where that is too few: `5 / 2` is `2.5`,
`1.5 / 2` is `0.75`, `0.5 / 0.25` is `2` and `7.50 / 2.5` is `3.0`. An inexact
one is rounded half-even to 28 significant digits: `10 / 3` is
`3.333333333333333333333333333`. Tolerance is inferred from the places a
number carries, so they are part of the value. The pinned engine often adds a
place (`2.50`, `0.750`, `2.0`) and keeps 29 digits of an inexact quotient, so
`Expenses:Food  5 / 2 USD` against `-2.54 USD` was refused unbalanced where
stock reads it clean inside the ±0.05 that `2.5` gives, `0.5 / 0.25 USD`
against `-2.04 USD` read clean where stock refuses it, a balance of
`-5 / 2 USD` failed against `-2.54 USD`, and three `10 / 3 USD` read clean
against `-10 USD` (w31-routine/228).

So the engine is handed stock's number: `withStockQuotients`
(`stock-quotients.ts`), after the sign rewrite in the `parseableFiles` chain,
writes each number expression that divides as its value, evaluated whole by
the same `Decimal` reader the syntax checks use (`numberExpressions`,
`posting-syntax-errors.ts`). The engine's `+`, `-` and `*` already give
`Decimal`'s results in an amount, so an expression without a `/` is left
alone there (a `custom` value is the exception, below). It reads
amounts, costs, prices, balances, `price` directives, `custom` values and
metadata alike; a shorter value is padded with spaces and a longer one
(`100 / 3` is `33.33333333333333333333333333`) moves the rest of its line, as
an interpolated figure does, but no line moves. Strings, comments, dates
(`2026/02/01`), tags, links, keys and a futures currency after a number
(`5/2USD` is 5 `/2USD`, which the engine cannot read: see
[a futures currency with a digit after its slash](#validation-a-futures-currency-with-a-digit-after-its-slash))
are left as written, and so are a division by zero,
which stock's parser cannot evaluate, a value with more than 28 digits
before the point, which the engine cannot hold, and a run that opens more than
100 parentheses, which would overflow the reader. Editing and source slices see
the text as written. Checked against stock 3.2.3 on 3,400 random expressions
in postings, costs, prices, balances, `price` directives and metadata: before,
325 of 500 differed; after, the only differences are digits past the 28th
decimal place, which the engine cannot hold (`1 / 7000`), and the sign of a
negative price, which stock folds and refuses. No tracked ledger fixture
changes. `yarn verify:rustledger`
(`scripts/stock-quotients.ts`) fails once the raw engine reads `5 / 2` as `2.5`
and the split clean, which is the cue to delete the rewrite.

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
its date and the kinds of its values. On a day where stock refuses a line, the
stream keeps the engine's file order rather than Beancount's line order, and
the scan reads the source with each refused directive blank. This was checked
against Fava 1.31 on 1,000 random ledgers of budgets: one or two files, every
shape above, refused lines, and fiscal years 06-30, 04-05, 15-31 and an
unreadable one. All 4,863 errors match Fava's in file, line and words.
`yarn verify:rustledger` (`scripts/fava-budget-errors.ts`) checks the issue's
repro, the 06-30 controls, a projected write and a refused entry edit. It fails
once the raw engine raises its own budget check as an error, because the error
would then be reported twice.

## Validation: a lone elided posting is not an error

Stock interpolation fills an elided posting from the transaction's residual.
When the elided posting is the transaction's only posting, there is no
residual, so stock drops the posting and reports nothing: the entry loads with
no postings, and `bean-query` returns no row for it. 0.24 reported
`BOOK` "interpolation failed: cannot infer currency for posting to account …"
for it (w31-routine/138). Since 0.25 the engine drops the posting as stock does,
and the service's rule for it is gone (w6/m14). The engine's `E3004`
"Transaction has only one posting" warning stays. A lone posting with a cost or
a price, or two elided postings, is still an error, as it is in stock.
`yarn verify:rustledger` pins the clean load.

Two or more elided postings in one transaction are refused in stock's words,
not the engine's (w31-routine/216). Stock's `categorize_by_currency` allows one auto
posting per transaction, whatever its currencies, reports `You may not have
more than one auto-posting per currency` on the last one, and books nothing of
the transaction. The engine reports `E3002` "Transaction has 2 postings with
missing amounts" on the transaction's line instead. In one currency it fails
the booking too and adds a `BOOK` error for the same mistake; in two it books
each elided posting against one currency's residual, so a hotel in EUR and a
taxi in USD with both card legs blank moved both cards, and a later
`balance … -100.00 EUR` on the EUR card passed where `bea check` fails it.
`autoPostingRefusals` (`auto-postings.ts`) reads the transaction's text where
the engine reports `E3002`, and when two of its postings are the account alone,
reports stock's error on the last one, drops the engine's errors on that
transaction, and marks it not booked and uncategorized: the balances, BQL, the
trial balance, the pads and balance checks, the checking plugins,
`implicit_prices` and a later sale's lots leave it out (`refused-lots.ts`).
Stock's words and place were chosen over `E3002`'s so that the hosted error
list reads as `bea check`'s does, line for line. A posting with a currency and
no number (`Assets:Bank  USD`) beside an elided one is no auto posting in
stock, which refuses it otherwise (below, w31-routine/217); a price and no units keeps
the engine's errors, as does a transaction that shares its date and narration
with another that writes the same accounts and units. Checked against stock
3.2.3 on 500 random ledgers of one to three amounts in USD, EUR and GBP (some
priced, some with only a currency, a buy at cost and a later sale) beside up
to three elided postings, with flags, metadata, comments, twins, pads and
balances: BQL matches stock on 490 (266 before) and the error lines on 394 (77
before), and none that matched differs. Of the 106 that still differ, 100 hold
a posting with only a currency, or a transaction that does not balance, which
the engine lists once per currency; the rest share a date and narration with
another transaction. `yarn verify:rustledger` (`scripts/auto-postings.ts`) pins
stock's answers through the services, and fails its raw-engine check once the
engine no longer books the two-currency trip, the cue to delete the rule.

A posting with a currency and no number beside an elided one fails its
currency group in stock's words too (w31-routine/217). Stock puts `Assets:Bank  USD`
in the USD group, where the one auto posting joins every group, and
`interpolate_group` fills one number per group: with two left out it reports
`Too many missing numbers for currency group 'USD'` on the group's first
posting that leaves one out, and books none of that group's postings
(`booking_full.py:226-233`, `865-874`). The transaction keeps its other
groups; with none, it keeps its entry and no posting. Two such postings in one
group fail it the same way. The engine reported `E3002` on the transaction's
line instead, and booked the bank leg against the residual: a lunch of
`12 USD` against a bank leg written `USD` and a blank cash leg moved the bank,
and a later `balance … 100 USD` on it failed where `bea check` passes it.
Given two such legs in one currency it refused the whole transaction, other
groups too. `autoPostingRefusals` (`auto-postings.ts`) reads the transaction's
text where the engine reports `E3002`. When no group is left, it reports
stock's errors, drops the engine's, and marks the transaction not booked but
not uncategorized: Fava's lists still read its narration, payee and tags, as
stock keeps the entry. The balances, BQL, the trial balance, the pads and
balance checks, `implicit_prices` and a later sale's lots leave it out, as
above. When another group is left, `failedCurrencyGroups` comments out the
failed groups' postings and books the source again, as for a sale that fails
in one group (below). A twin is told by the units its text writes, as the
engine drops a posting it fills nothing into. A sale of `{}` from no lot
beside a blank leg keeps the engine's words on its first line, where stock
reports `Too many missing numbers` on the sale. Checked against stock 3.2.3 on
800 random ledgers of one to three amounts in USD, EUR and GBP (some priced, a
buy at cost) beside up to two postings with only a currency (some priced) and
up to two blank ones, with flags, metadata, comments, twins, a later sale, pads
and balances: BQL and the trial balance match stock on 782 (366 before) and the
error lines on 480 (125 before), and none that matched differs. The 18 that
still differ hold a priced residual the engine keeps to 29 digits where stock
rounds to 28; most error lines that differ are a sale of `{}` from no lot, or
a transaction that does not balance, which the engine lists once per currency.
`yarn verify:rustledger` (`verifyUnfilledGroups`) pins stock's answers for a
lunch, a two-currency trip and a refused buy through the services, and fails
its raw-engine check once the engine no longer books the lunch, the cue to
delete the rule.

A price with no number on a posting at cost is a number its group leaves out
too (w31-routine/220). Alone, stock says it cannot infer that price and keeps the
posting booked (`PRICE_AT_COST`, w31-routine/219); beside a blank leg, a leg with a
currency and no number, units left out (`QAX {10 USD} @ USD`) or a second
such price, it says `Too many missing numbers for currency group 'USD'` on
the group's first posting that leaves a number out and books none of the
group. The engine booked the posting with no price and reported nothing, so
the ledger listed one `PRICE_AT_COST` per such posting and kept the buy in
every balance, BQL, the trial balance and a later sale's lots, where stock
leaves it out. `auto-postings.ts` now reads each transaction whose text
leaves a price out at a cost, as it reads one the engine reports `E3002` on:
with no group left, the transaction is refused as above and the ledger's
`PRICE_AT_COST` and `Cannot infer per-unit cost only from total` on its
postings give way to stock's error; with another group left, the failed
group's postings are commented out and the source booked again. A `@@` price
beside units left out is no number left out, as stock's parser drops it. A
twin is told apart by the price it books, as the engine books none for a
price left out at cost. A cost spec that leaves its number out (`{}`,
`{USD}`) leaves none out on a sale, which takes the lot's, and one on a buy;
where that decides the group the transaction keeps the rules above, so
`10 QAV {} @ USD` beside a full bank leg still reads `PRICE_AT_COST` where
stock says `Too many missing numbers`. So does a group whose sale the engine
could not match, which stock refuses before it fills a number. Checked
against stock 3.2.3 on 1,600 random ledgers of buys and sales at cost in
every cost spelling, each price written, left out or `@@`, units left out,
blank legs, legs with only a currency, a EUR fee, twins, a later sale and an
assertion: of the 1,174 stock loads without crashing, the error lines match
on 1,018 (473 before) and BQL on 1,044 (366 before), and none that matched
differs. Of the 206 that still differ, 128 hold `{}` or `{USD}` before a
price, and 44 a twin whose engine error cannot be placed. `yarn
verify:rustledger` (`verifyPricedUnfilledGroups`) pins a buy with a blank
leg, one that keeps its EUR fee, a later sale that finds no lot of it, units
left out and two prices left out through the services, and the write
preview; its raw-engine check fails once the engine reports a price left out
at cost.

## Booking: a cost currency left out

Stock decides the cost currency of a posting whose cost spec leaves it out
before it books (`categorize_by_currency`): the posting's price currency
(`-3 QAS {} @ 25 USD` is a USD cost), else the transaction's one other
currency when the posting is its only one of unknown currency (`-3 QAS {}`
against `75 USD` and an elided gain), else the account's lots when they are
all in one cost currency. Only lots in that currency can match. The pinned
engine matches a reduction's lots on the cost spec's own fields, so an empty
currency matched lots in every cost currency. With a `{10 EUR}` lot bought
before a `{30 USD}` one, a FIFO sale for USD took the EUR lot and booked
30 EUR and -75 USD to `Income:Gains` where stock books 15 USD; a sale larger
than the USD lots took both where stock refuses `Not enough lots to reduce`;
and STRICT found two lots where stock finds one (w31-routine/198).

`withCostCurrencies` (`cost-currency.ts`, in the `parseableFiles` chain)
writes the currency of the first two rules into the braces before the engine
books: `{}` becomes `{USD}`, `{10}` `{10 USD}`, `{2026-02-01}`
`{USD, 2026-02-01}` and `{{500}}` `{{500 USD}}`. No line moves. For a sale,
the third rule needs no rewrite: with one cost currency held, every lot the
engine can match is in it. A buy is another matter. Of two buys `{20}` and
`{22}` against `-42 USD` into an account holding one `{10 EUR}` lot, stock
makes two EUR lots and refuses the transaction `Transaction does not
balance: (-42 USD, 42 EUR)`; the engine took the USD leg's currency, booked
two USD lots and reported nothing, and failed `{20}` outright where an auto
posting was the only other one (w31-routine/202). `withHeldCostCurrencies` reads the
account's lots off the first booking, each such transaction in the currencies
stock gives it, and where the engine took another currency (or none) for one
of the transaction's costs, writes the lots' currency into all of them and
books the source again, until it takes no other. Every later booking of the
parse reads that source, and BQL reads the snapshot's materialized stream for
such a ledger. The engine lists the unbalanced buy once per currency
(`residual 42 EUR`, `residual -42 USD`), as it lists every transaction that
does not balance in two, where stock lists it once. Where none of the three
settles the currency,
`costCurrencyRefusals` reports stock's `Failed to categorize posting N` on
the posting's line (table above), drops the engine's own errors on that
transaction and marks it not booked, so the balances, BQL and the pads leave
it out. A transaction its date, narration and accounts cannot tell from a
twin is left as the engine booked it. A later sale no longer books against
the lots of a refused buy (below, w31-routine/200), and a sale the engine could not
book shows the currency written in.

Checked against stock 3.2.3 on 800 random ledgers of lots in two cost
currencies and sales in every cost spelling (`{}`, a number, a date, a label,
the currency, with and without a price, against legs in one currency or two):
97 that differed match stock's errors, BQL and trial balance now, and none that
matched differs. With the lots' currency written into buys, 17 more of the
same ledgers match stock's BQL and trial balance and 10 more its error lines.
Two whose error lines matched by chance no longer do: one lists the engine's
two `Transaction does not balance` errors for a buy now booked as stock books
it, the other an interpolation failure on the transaction's line, where stock
puts it on the posting's.
A ledger with such a buy is booked twice: on a 20,000-transaction ledger with
400 of them, a parse takes 0.63 s instead of 0.43 s and an uncached query
1.2 s instead of 0.4 s (in process, Node 22). With 400 sales whose cost the
lots settle and the engine books in their currency, a parse takes 0.45 s
instead of 0.42 s; a ledger that leaves no cost currency to the lots is
unchanged.
`yarn verify:rustledger` (`scripts/cost-currency-inference.ts`) pins stock's
answers, and fails its raw-engine checks once the engine takes the USD lot for
`{} @ 25 USD` itself, the cue to drop the rewrite, or the EUR lots' currency
for the two buys, the cue to drop `withHeldCostCurrencies`.

The same step gives a price written without its currency on a posting at cost
the cost's currency (`booking_full.py:361-362`): `-3 QAR {100.00 USD} @ 120.00`
sells at 120.00 USD, `@@ 250.00` on two units at 125.00 USD. Where the cost
leaves its currency out too (`{} @ 130.00`), both take the one the
transaction or the account's lots give. The pinned engine read such a ledger
clean and dropped the price, so BQL's `price` was NULL, the journal showed no
price, `implicit_prices` drew none and the capital gains listed the sale only
as an unpriced reduction (w31-routine/300). `withCostCurrencies` writes the cost's
currency after the price's number where the text settles it
(`@ 120.00 USD`), and `withHeldCostCurrencies` writes it, with the cost's,
where the account's lots do, booking the source again. Since 0.25 the engine
prices a `@@` such a sale splits across lots as stock does (w6/m14), and the
journal shows stock's 28-digit quotient of such a total (`stock-per-unit.ts`). A price without a cost keeps the engine's
interpolation, which matches stock. Against stock 3.2.3 on 4,000 random
ledgers of bare prices after every cost spelling (`@`, `@@`, an expression, a
comment, CRLF, a buy, units left out, lots in one cost currency or two, a sale
split across lots), 909 that differed match stock's entries and error lines
now, and none that matched differs; what is left are sales its date,
narration and accounts cannot tell from a twin, which stay as the engine
booked them, and differences a written currency shows too. With 5,000 sales
whose bare price only the lots settle in a 20,000-transaction ledger, a parse
takes 1.4 s instead of 0.86 s; a bare price the text settles costs nothing.
`yarn verify:rustledger` (`scripts/bare-price-at-cost.ts`) pins stock's
answers through the journal, BQL and `#prices`, and fails its raw-engine check
once the engine gives such a price the cost's currency itself, the cue to drop
the price inserts.

A posting may leave its units out altogether at a cost or a price
(`Assets:Euro  @ 1.10 USD` against `-110.00 USD`, `Assets:Broker  {110.00 USD}`
against `-550.00 USD`): stock interpolates the number, and takes the currency from the
account's holdings before the transaction, at cost or not, when they are in
exactly one currency (`booking_full.py:435-447`). An account holding 50 EUR
books `100 EUR @ 1.10 USD`; one holding 5 QAVTI books `5 QAVTI {110.00 USD}`.
The engine gave the posting its price's currency (`110.00 USD @ 1.10 USD`, a
residual of 11 USD) and refused the cost (`interpolation failed: … a cost spec
names the cost currency`), and booked `100.00 USD @ 1.00 USD` clean into an
account holding nothing, where stock refuses it (w31-routine/245). The same walk now
reads each account's positions too: `withHeldCostCurrencies` writes the one
currency in front of the cost or price (`Assets:Euro  EUR  @ 1.10 USD`; after
a number written without one, `100 EUR @`) and the source is booked again, and
`costCurrencyRefusals` reports `Could not resolve units currency` (table above)
where the holdings are in no currency or two. A transaction it refuses adds
nothing to the holdings a later one reads, and one whose units the engine took
in another currency counts in the walk's currency until it is booked again, so
a later posting after a sale that empties the account is judged again on the
last booking. Of 700
random ledgers of such postings beside buys, sales, pads and lots, 529 that
differed from stock 3.2.3 match its error lines and BQL balances now, and none
that matched differs; the rest differ where the group leaves two numbers out
(stock's `Too many missing numbers`, which the engine words and places
otherwise with the currency written in too) or in the 28th digit of an
interpolated number. Such a ledger is booked twice: 3,000 such buys parse in
0.13 s, where the same buys written out take 0.07 s (warm, in process, Node
22).
`scripts/units-currency-inference.ts` pins stock's answers through the
services, and fails its raw-engine check once the engine takes the account's
currency itself, the cue to drop the units rewrite.

## Booking: a sale after a refused transaction

The ledger refuses two kinds of transaction the engine books: a sale from an
`AVERAGE` position (w31-routine/183) and a cost whose currency stock cannot categorize
(above, w31-routine/198). Stock refuses them before they reach an inventory. The engine
has booked them, so a later sale from the same account booked against their
lots: after a swap out of an `AVERAGE` position into `2.5 QAL {20 USD}`, the
next LIFO sale took that lot and booked a 20 USD gain where stock takes the
10 USD lot and books 40 USD; a sale of 9 was booked where stock holds 8 and
refuses `Not enough lots to reduce`; a STRICT sale stock books was refused as
ambiguous; and a FIFO sale took a refused `{20}` buy's lot instead of the
`{10 USD}` one.

When a refused transaction the engine booked posts at cost to an account that
a later transaction also posts to at cost, the service books the source a
second time with the refused transactions blanked out, line for line, as BQL
reads them (`refused-lots.ts`, w31-routine/200). Every other transaction takes its
postings from that run, and so do the padding and every check except a parse
error, all on the same files and lines. The refused transactions keep the
engine's booking and the errors on their own lines, so they are still listed
and marked not booked. The refusals are then read again from the result, and
the source booked again until they settle. The source-details probe books the
same way, so a sale's Entry Context opens with the lot it took, and BQL runs
over the snapshot's materialized stream for such a ledger. An `AVERAGE`
account's own lots do not count, as every sale from it is refused anyway. Only
a ledger with a transaction that posts at cost both to an `AVERAGE` account and
to another one, with a cost that leaves its currency to the account's lots, or
with a transaction refused for a second auto posting or a currency group it
cannot fill (above, w31-routine/216, w31-routine/217), runs the check. If the two runs cannot
be matched transaction for transaction, the engine's booking stays.

Checked against stock 3.2.3 on 800 random ledgers mixing `AVERAGE` swaps into
and out of `FIFO`, `LIFO`, `HIFO` and `STRICT` accounts, buys refused for their
cost currency, later sales in every cost spelling, pads and balances: 318 that
differed in their error lines, BQL or the trial balance match now, and none
that matched differs (an interpolation failure aside, which the engine places
on the transaction's first line and stock on the posting's). On a
20,000-transaction ledger with a hundred such
swaps, a parse takes 0.8 s and an uncached query 1.7 s instead of 0.85 s (in
process, Node 22); a query once the parse is cached takes 0.3 s. The parse
was 1 s before: placing each refused `AVERAGE` sale read every entry of the
ledger, and now reads only its day's (`entryLocator`), which also takes a
ledger with 400 such sales and no swap from 0.9 s to 0.5 s.
`yarn verify:rustledger` (`scripts/refused-lots.ts`) pins stock's errors, the
journal's not-booked marks, each sale's Entry Context, the trial balance and
BQL, on a plain ledger, a padded one and a refused buy.

## Booking: a posting at cost beside a position held without a cost

A sale is sometimes written without its lot (`-2 QAV @ 25 USD` instead of
`-2 QAV {} @ 25 USD`), and a short sale can be written that way too. Stock keeps
such a posting as a position with no cost beside the account's lots, so the
account holds QAV with both signs. Its booking then reads any later posting at
cost into that account as a reduction, because the inventory holds a position
of the other sign (`Inventory.is_reduced_by`, `booking_full.py:628-633`), and
matches it against the positions that have a cost only (lines 642-660). The
engine looks at the lots alone, finds none of the other sign, and books the
posting as a new lot. After `6 QAV {30 USD}` and `-2 QAV @ 25 USD`, a buy
`1 QAV {10 USD}` read as clean on every surface where `bean-check` and
`bea check` refuse it `No position matches`, the new lot showed in holdings, BQL
and the balances, and `implicit_prices` drew a 10 USD price from it; the cover
`3 QAV {20 USD}` of a short sale written that way failed the statement's
balance `-3 QAV`, which stock passes (w31-routine/203).

`uncosted-reductions.ts` walks the booked stream in stock's order with each
account's positions, its lots and the units it holds without a cost. For each
posting at cost that stock reads as a reduction and the engine as a new lot, it
reads the cost spec off the posting's line and matches it as stock does: the
per-unit number (a total divided as Python's `Decimal` divides it), the
currency, the date and the label it writes. With no lot matching, under FIFO,
LIFO or HIFO (whose lots all have the posting's own sign), under STRICT with two
lots or one too small, and under AVERAGE, the transaction is refused in stock's
words on its first line, the engine's own errors on it give way, and it is
marked not booked, like the ledger's other refusals: the balances, BQL, the
pads, the balance checks and a later sale's lots leave it out (above). A STRICT
match of one lot books the posting into that lot, at its cost and date:
`withMatchedLotCosts` writes them into the braces (`{}` becomes
`{30 USD, 2026-11-02}`) and the source is booked again, so `1 QAV {}` against
`-10 USD` does not balance, as in stock, and `1 QAV {30 USD}` joins the lot
instead of starting one dated the day it was bought. A fee in another currency
keeps its group (`currency-groups.ts`). An account opened `"NONE"` takes no
part. The error quotes the posting as stock's `to_string` prints it
(`"1 QAV {10 USD}"`), not as the `Posting(…)` repr `bean-check` prints, and a
write's new errors are matched without the balance or the lots quoted.

Stock refuses these transactions, the `AVERAGE` sales and the costs it cannot
categorize (above) while it books, before any plugin runs. The engine had
already drawn an `implicit_prices` price from each, which
`refused-implicit-prices.ts` now takes out when nothing else implies it and no
`price` directive writes it; and the checking plugins no longer read them
(above). A ledger booked again without its refused transactions (above) takes
its prices from that booking, so a sale that books only once a refused buy is
gone draws its price.

Checked against stock 3.2.3 and beanquery 0.2.0 on 1,050 random ledgers of lots
in `FIFO`, `LIFO`, `HIFO`, `STRICT` and `NONE` accounts, sales written with and
without their cost, conversions, prices and stock's checking plugins: the BQL
balances of 61 more match stock (5 still differ, for older reasons), the prices
and `#prices` of all 55 that differed match, and the error lines of 43 more
match; 44 more match on everything, and none that matched differs on any of
them. 1,100 ledgers from the corpora of the rules above are unchanged. The
error lines still off are older: an interpolation failure the engine places on
the transaction's line, a twin entry it cannot place, and plugin checks over a
transaction the engine itself fails. On a 20,000-transaction ledger in 50
`FIFO` accounts, a parse takes 0.66 s and an uncached query 0.31 s with no
account written both ways, as before; with 100 sales written without their
cost, 0.9 s and 0.6 s instead of 0.68 s and 0.31 s; with 100 buys refused too,
1.2 s and 1.1 s (in process, Node 22). `yarn verify:rustledger`
(`scripts/uncosted-reductions.ts`) pins stock's errors, the journal's
not-booked marks, the trial balance, BQL and `#prices` for a buy no lot
matches, a short sale's cover with its balance, a STRICT `{}`, a FIFO match and
a cover with a EUR fee, and fails its raw-engine check once the engine refuses
the buy itself, the cue to drop the rule.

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
(w6/m14), and `stock-implicit-prices.ts` no longer draws them again: it only
lists a day's prices in stock's order (below). `none-lot-dates.ts` still dates
the lot of a transaction the engine refuses, which the journal lists with its
postings. `yarn verify:rustledger` (`scripts/none-implicit-prices.ts`) pins
the raw engine's prices, the commodities, the `prices` table and the
`at_value` balance sheet for the buy back and the sale at a lot's cost and
date, with FIFO and STRICT controls.

## Prices: a day's written and drawn quotes in line order

Stock gives each price `implicit_prices` draws its transaction's file and line,
and sorts a day's entries by line alone (`entry_sortkey`), so a drawn price sits
right after its transaction, among the day's written prices. The price map keeps
the last of a day's quotes of one pair. The engine lists a day's written prices
first and the prices it draws after them, in the order it loads their
transactions. So a `price HOOL 110 USD` written below a same-day buy at
`{100 USD}` is the day's quote in stock, and the engine's was the buy's 100,
under every booking method. The holdings, the `at_value` statements, the
commodities, BQL's `#prices`, `getprice` and `value()` read that 100 for the day
and every later day until the next quote. Of two same-day buys in two files,
stock's last quote is the one on the higher line, and the engine's was the one
in the file it loads last (w31-routine/368).

`stock-implicit-prices.ts` lists such a day's prices in stock's order, for every
booking method. It reads the days where a drawn quote sits beside a written
quote of its pair, or, in a ledger of several files, beside another drawn one;
in one file the engine draws in stock's order. It walks the booked stream as
stock's plugin does to learn which transaction draws each price, and places
each written price at its line and each drawn price after its transaction, the
day's transactions mapped one to one onto the source's, by line and then load
order. The day's prices are then listed in that order at the end of the day's
entries, where the engine's drawn ones sit. A day changes only when one pair's
quotes come in another order. The engine's drawn prices are kept, and a day
stock draws other prices on is left as the engine listed it,
as is a day whose written price is an expression or whose transactions do not
map onto the source's. Such a snapshot is marked `stockImplicitPrices`, as in
the section above, and BQL reads its stream when the entry point runs the plugin
and a file writes a price on a day that has a transaction.

Checked against stock 3.2.3 and beanquery 0.2.0 on 1,300 random ledgers of
buys, sales and written prices on the same days under every booking method
(`STRICT`, `FIFO`, `LIFO`, `HIFO`, `NONE`, `STRICT_WITH_SIZE` and the default),
in one file or two, 600 of them with odder source (slashed dates, flags,
comments, metadata, `@@` totals, notes, pads, a second quote currency); 819 are
clean in stock. Before, a pair's same-day order differed on 385 of them and
`getprice` on 337. Now the order, BQL's `#prices` and `getprice` match on every
one; the last eight, which differed in the set of prices (a sale at an `@`
price in `main.bean`, on a higher line than the same-day buy in an included
file that it sells from, which the engine booked first, drew no price), match
since the stock-ordered booking supplies its prices too (w31-routine/369). The 36
clean earlier QA ledgers left over above match too; across all 728, clean or
not, 134 now match stock's pair order that did not, and none that matched
differs. On a 20,000-transaction ledger that reorders every day, a parse takes
about 0.2 s longer (1.1 to 1.4 s, on a busy host) and an uncached query 0.95 s
instead of 0.42 s; a ledger with no price written on a trade day parses and
queries as before (in process, Node 22). `yarn verify:rustledger`
(`scripts/implicit-price-order.ts`) pins the commodities, the `prices` table,
`getprice` and the `at_value` balance sheet for a price written below a buy
under each booking method, in one file and two, for two buys in two files, and
for the control written above the buy, and fails its raw-engine check once the
engine lists a day's prices by line, the cue to drop the reordering.

## Booking: a sale that fails in one currency group

Stock books a transaction one currency group at a time
(`booking_full.py:161-250`): it groups the postings by the currency they weigh
in (the cost currency, else the price currency, else the units'), and an auto
posting joins every group. When a sale in one group cannot be booked (`No
position matches`, `Not enough lots to reduce`, `Ambiguous matches`, `AVERAGE
method is not supported`), stock skips that group alone and keeps the
transaction with its other groups, which move the balances. The engine refuses
the whole transaction, and so did the ledger's `AVERAGE` refusal (above), so a
FIFO sale larger than the lots with a 3 EUR fee on the same transaction left
the fee out of every balance, BQL and the trial balance, and a later assertion
on the EUR account failed beside the sale's own error: `Balance failed for
Assets:…:Eur: expected -3 EUR, got 0 EUR` (w31-routine/201).

`failedCurrencyGroups` (`currency-groups.ts`) reads the first booking's failed
sales: the engine's `No matching lot`, `Not enough units` and `Ambiguous lot
match` errors, found on their transaction by date and narration, and the
`AVERAGE` refusals. It puts each posting of such a transaction in its group
from the text, as stock does: a cost that leaves its currency out takes its
price's, else the cost currency the account's lots are all in. When the failed
sale's group is one of two or more, the parse books the source again with that
group's postings (their metadata and comments too) commented out, line for
line, and every later booking of the parse reads that source: the pads and
balance checks, the source-details probe and BQL. The transaction keeps its
other groups' postings in the journal, Entry Context, the balances and BQL, is
not marked not booked, and keeps the sale's error on its first line. A fee
priced into the sale's currency (`3 EUR @ 1.10 USD`) weighs in its group and is
refused with it, as in stock. A transaction stays refused whole where its text
does not settle stock's groups (two auto postings, a cost currency the
account's lots do not tell), where its failed sales are in two groups, or where
it shares its date and narration with a transaction refused whole, whose error
could then no longer be placed. A group that fails to interpolate for a
posting with a currency and no number or a price left out at a cost (`Too
many missing numbers for currency group`, above, w31-routine/217, w31-routine/220) is
commented out the same way; one that fails for a cost that leaves its number
out still refuses the whole transaction, where stock keeps the other groups.

Checked against stock 3.2.3 on 800 random ledgers of `FIFO`, `LIFO`, `HIFO`,
`STRICT` and `AVERAGE` sales in every cost spelling (too large, of no lot,
ambiguous), beside no other leg, a balanced, unbalanced or priced EUR pair, an
auto EUR leg or a third pair in GBP, with posting metadata, flags, twins, CRLF
line ends, pads and balances: the BQL balances and the trial balance of 792
match stock (292 before), and the error lines of 690 (576 before); none whose
balances matched differs. Three whose error lines matched listed one more:
the engine's own error for an `AVERAGE` sale it also refused, beside `AVERAGE
method is not supported`, which stock does not list and the ledger now drops
(below). A ledger with such a sale is
booked twice: on a 20,000-transaction ledger with 400 of them, a parse takes
0.8 s instead of 0.53 s and an uncached query 0.54 s instead of 0.43 s (in
process, Node 22). With 400 `AVERAGE` sales and no other group, a parse takes
0.54 s instead of 0.49 s; a ledger with neither is unchanged.
`yarn verify:rustledger` (`scripts/currency-groups.ts`) pins stock's errors,
the journal's not-booked marks, the sale's Entry Context, the trial balance and
BQL for a sale of no lot, one too large (also padded), a STRICT sale matching
two lots and an `AVERAGE` sale, each with a EUR fee, and a fee priced into the
sale's group; it fails its raw-engine check once the engine books the other
groups itself, the cue to drop the rule.

The failed sale is a reduction, not every posting at cost in its account
(w31-routine/355). The account alone put a buy into the same account in the failed
set too, so a transaction that sold a USD share one unit too many and bought a
EUR fund into the same brokerage account had two failed groups and was refused
whole, and a later `balance … 4 QARB` failed beside the sale's error, where
stock books the fund. A posting is now the failed sale only when it is at cost
in the account the refusal names, in the commodity the error names (`No
matching lot for QARA`, `Ambiguous lot match for QARA`), and reduces the
account's positions before the transaction as stock's `is_reduced_by` reads
them: a position in that commodity, at cost or not, has the other sign. The
positions are the booked stream's, without the transactions refused. Of two
such sales left, `Not enough units … requested 3` takes the one of 3 units.
Each test narrows the postings only where one passes it, so where the error
does not tell (two sales of the commodity it names in two groups, either of
which could match no lot) every posting it may be stays in the failed set, and
the transaction stays refused whole. A failed sale that is its account's one
posting at cost skips the positions.

Checked against stock 3.2.3 on 2,800 random ledgers, 1,500 of a sale too
large, of no lot, ambiguous or from an `AVERAGE` position beside buys, short
sales and other sales at cost in the same account in one to three currencies,
and the 1,300 of the run that found it: the booked postings and error lines of
2,430 match stock (2,209 before), and none that matched differs. Two that
differed before differ another way: a posting of zero units at a cost, which
stock never reads as a sale and the engine refuses, now leaves out its group
alone, and stock's `Amount is zero` on it with it; and a transaction in an
account the ledger had already booked apart from stock is read against
positions stock does not hold. With 400 such sales in 20,000 transactions, the
transactions now booked twice, a parse takes 0.82 s instead of 0.48 s; a fee
in another account is unchanged. `yarn verify:rustledger`
(`scripts/currency-groups.ts`) pins stock's error, the Entry Context, the
trial balance and BQL for a sale too large, a STRICT sale matching two lots, a
sale of no lot and an `AVERAGE` sale, each beside a fund bought into the sale's
account in another currency.

## Booking: an AVERAGE sale the engine also refuses

Stock books a currency group's sales in turn and stops at the first that
fails, with that one error (`book_reductions`, `booking_full.py:564-680`). A
sale from an `AVERAGE` position fails `AVERAGE method is not supported` before
its size is checked, so `-15 QAX {}` from a position of 10 has that error
alone. The engine refuses the same sale `Not enough units in Assets:Avg:
requested 15, available 10`, and the ledger listed both: one more error on
`checkLedger`, in every write preview's count of new errors, and against `bea
check` (w31-routine/202). `averageBookingErrors` (`average-booking.ts`) now returns the
engine's errors for a reduction that name the refused sale's account on the
same transaction, found by its date and narration, and the parse drops them;
so does a sale refused in one currency group of several (above). A
transaction that shares its date and narration with one the ledger does not
refuse keeps them, as the error could be the other's.

Two cases still differ. When another sale in the `AVERAGE` sale's group fails
too, stock lists the error of whichever comes first, and the ledger lists both
(a FIFO sale of more than its lots beside an `AVERAGE` sale into one USD leg).
And an `AVERAGE` sale whose cost matches no lot (`-5 QAX {99 USD}`) is `No
position matches` in stock, where the engine books it at the average and the
ledger lists `AVERAGE method is not supported` with the engine's
`Transaction does not balance`.

Checked against stock 3.2.3 on 1,200 random ledgers mixing `FIFO`, `LIFO`,
`STRICT`, `HIFO` and `AVERAGE` accounts, buys whose cost leaves the currency
to the lots, sales too large, of no lot or ambiguous, and legs in one, two or
three currencies, together with the cost currency rule above: the error lines
of 539 match stock (443 before) and the BQL and trial balance of 984 (885
before); none that matched differs. `yarn verify:rustledger`
(`scripts/average-sale-not-booked.ts`) pins stock's one error for a sale
larger than the position, and fails its raw-engine check once the engine stops
refusing that sale itself.

## Booking: an elided posting's rounding

Stock fills an elided posting with the transaction's residual and rounds it to
twice the currency's tolerance (`quantize_with_tolerance`): the currency's own
`inferred_tolerance_default`, widened by the decimals the transaction writes
the currency with and, under `infer_tolerance_from_cost`, by its costs and
prices. The `*` default is only the fallback for a currency the transaction
implies no tolerance for. Under `use_precise_interpolation` the smallest of
these rounds, not the largest, and a tolerance whose doubled digits number five
or more leaves the residual as it is. The pinned engine rounds with the largest
of the written decimals, the currency's own default and `*`, and only where the
transaction writes the currency with decimals; it ignores
`use_precise_interpolation` and the cost and price shares. Under `*:0.005`,
three hotel nights at `80.00 EUR @ 1.0937 USD` with the bank leg elided booked
`-87.496 USD` each where stock books `-87.50 USD`, so the statement's
`balance … -262.50 USD` failed by 0.012 USD; and `Equity:E` against
`20.057 USD` booked `-20.06 USD` where stock keeps `-20.057 USD` (w31-routine/199).

`withStockInterpolation` (`interpolation-rounding.ts`, in the
`parseableFiles` chain after `withCostCurrencies`) writes stock's number after
the account of each elided posting (`Assets:Bank` becomes
`Assets:Bank  -87.50 USD`), so the balances, BQL and the journal read it. It
writes every such posting when the entry point sets a `*` default above zero,
`infer_tolerance_from_cost` or `use_precise_interpolation`. Without them the
engine rounds with stock's tolerance, since a residual the text fixes is in a
currency a line names and both apply that currency's own default, but it
weighs a `@@` total at face value where stock divides it to 28 digits. At a
tie that dust decides the cent: `222.49 EUR @@ 44.235 USD` and `0.45 USD`
leave stock `44.68500…01 USD` and an elided bank leg of `-44.69 USD`, where
the engine rounded `44.685` half-even to `-44.68`, so an assertion with an
explicit tolerance failed on hosted only; under `USD:0.01`, `2.155 USD` fees
beside `52.61 EUR @@ 56.00 USD` booked `-58.16` for stock's `-58.15`
(w31-routine/660). So there it writes the posting of a transaction with a `@@`
total whose residual stock rounds, and a file with no `@@` is not read. No
line moves. It weighs the other
postings from their text, a `@@` total and a `{{…}}` total divided to 28 digits
as stock divides them. Left as the engine books it: a residual a lot booking
decides (a sale written `{}`, which `booked-fills.ts` writes once the engine
has booked, below), a compound cost, a cost or price with a number
left out, a residual in two currencies or none, two elided postings, and an
unrounded residual that Python's 28-digit division leaves off the engine's
face-value sum, which the engine would then find unbalanced.

Checked against stock 3.2.3 on 900 random ledgers of `*`, own-currency and
zero defaults, multipliers, `infer_tolerance_from_cost` and
`use_precise_interpolation`, with plain, priced (`@` and `@@`) and costed
(`{…}` and `{{…}}`) postings: 511 elided postings that differed book stock's
number now, none that matched differs, and the 13 still off are 28-digit dust
(at most `1E-23`). On 300 more with balance assertions, 181 more book stock's
number and every error line matches stock. On 1,200 ledgers with no option,
`USD:0.01`, `USD:0.05` and `CHF:0.05`, each an elided leg beside a `@@` total at
a tie, 90 legs differed and none does now. In one, where the residual's sum
passes 28 digits and stock's context rounds the dust away, stock books the
same cent and then reports its own transaction unbalanced by
`0.005000000000000000000000001 USD`, which hosted does not. On 800 random
ledgers of `@@`, `@`,
plain and costed postings without the three options, the 8 legs that differed,
all at a tie, book stock's number and nothing else changed. A 1 MB ledger with
a `@@` total in every transaction parses in about 870 ms instead of 740 ms on
its first read, and one without any as before. `yarn verify:rustledger`
(`scripts/interpolation-rounding.ts`) pins stock's answers on the parse and
BQL, and fails its raw-engine check of the tie once the engine books
`-44.69 USD` there, the cue to drop the rewrite beside a `@@` total.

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
and `bea check` refuse both. `addLedgerEntries`' precheck already refused the split `UNBALANCED`, while
`appendLedgerText`, the file writes and `checkLedger` accepted it (w31-routine/229).

Since 0.25 the engine reads `*` as stock does (w6/m14), and the
`total-rounding.ts` recheck that reported such a transaction from its text
is gone. A currency the transaction writes only in whole numbers or as a
price keeps the `*` fallback (`12 QAS @ 33.3333 USD` against `-400 USD` stays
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
`Transaction does not balance: (-0.6 USD)` (w31-routine/230). A price was already
rechecked here (w31-routine/174).

Since 0.25 the engine caps a cost's share itself (w6/m14), and the
`total-rounding.ts` recheck that reported such a transaction from its text
is gone. A cost and a price on one posting widen by 0.5 each, so
`10.7 QAX {101 USD} @ 110 USD` against `-1081.3 USD` stays clean, as in stock.
`yarn verify:rustledger` pins stock's answer on each form and on the raw
engine.

## Balance check: a sale that takes a whole lot

Stock's booking hands a sale `min(abs(lot), abs(units))` of each lot it
reduces (`booking_method.py`), and Python's `min` returns the first of two
equal `Decimal`s, so a sale that takes a whole lot is booked at the lot's own
units: after `6.0 QAY {465 USD}`, `-6 QAY {}` books `-6.0`, and after
`6 QAY {465 USD}`, `-6.0 QAY {}` books `-6`. `infer_tolerances` reads that
exponent. The pinned engine keeps the written units, so under
`infer_tolerance_from_cost` the first sale against `2789.6 USD` was refused
`residual -0.4 USD` where stock widens USD by 0.5, and the second read clean
where stock refuses it (w31-routine/231). A partial sale keeps its written units in
both. A FIFO, LIFO or HIFO sale across lots, or a STRICT one that takes every
matching lot, is split per lot, and each lot it takes whole is booked at that
lot's units; the engine splits it too but books the last lot at what is left
of the written units (`-3.50` from lots `1.500` and `2` books `-1.500` and
`-2`, the engine `-2.000`).

`booked-units.ts` follows each account's lots through the booked stream once
a parse, as stock's inventory keys them (a `Decimal` sum keeps the smaller
exponent, so `6.0` less `-2` holds `4.0`), and gives a sale that takes a whole
lot the lot's units. An account opened `"NONE"` reduces no lot, and a refused
transaction books nothing. `total-rounding.ts` rechecks such a transaction
when it is off on either set of units (under the option, or beside a posting
of the same commodity without a cost, the only other place those units
count). Where stock refuses it, the residual is reported (`E3001`) on its
line, so a write is refused `UNBALANCED`. Where stock balances it and the
written units alone leave it off, the engine's own imbalance on that line is
withdrawn, so `checkLedger`, the post-write report and the write gates, which
read the same list, accept it as stock does. A sale the engine splits across
lots is now matched to its one written line; the engine caps its cost's
share itself since 0.25 (`-4.0 QAY {101 USD}` from lots `3` and `4.0` against
`404.900 USD` is refused `0.900`, w31-routine/230). `sellgains` (`sell-gains.ts`) reads the same units for its
tolerance and its priced value: `-6 QAY {465 USD} @ 240.31 USD` from a `6.0`
lot against `1441.0 USD` and gains of `1349.0 USD` is clean, as in stock, and
from a `6` lot written `-6.0` it is refused `(1441.86 USD) vs. (1441.0 USD)`,
where it read clean before.

`addLedgerEntries`' structured precheck reads an entry before it reads the
ledger, so it cannot see the lots a sale takes (w31-routine/233). It leaves a residual
that the booked units could cover to the post-write gate, whose parse books
the sale against the lots as above (`lotsUnseen` in `transaction-balance.ts`).
Under the option, that is any residual in a posting's cost and price
currencies: a sale split across lots widens them once per lot, so no bound can
be checked up front. A residual in the posting's own commodity, beside the
same commodity held without a cost, is left to the gate only up to a tenth of
the multiplier (`0.05`, from a lot written to one decimal), the most booked
units imply. So after a `6.0` lot, `-6 QAY {465 USD} @ 240.31 USD` against
`2789.5 USD` is written, as stock accepts it, where the precheck refused it
`residual -0.5 USD`. Against `2791.1 USD` the gate refuses it `UNBALANCED`.
Without the option, a residual in the cost currency is still refused up front.
On 5,100 random structured sales and buys at cost, every verdict matches stock
3.2.3. They mixed lots and sales written with differing decimals, the STRICT,
FIFO, LIFO and HIFO methods, a price or none, the option or none, tolerance
defaults, and the commodity moved beside the sale. On 3,100 of them, the
precheck had refused 195 entries that stock accepts. `yarn verify:rustledger`
pins the precheck and the gate on each form.

A sale beside an elided leg is weighed as stock weighs it (w31-routine/232). Stock
fills the leg before it books, rounding it to the tolerance of the lines as
written (`booking_full._book` infers it from `entry.postings`), then checks the
balance on the units it books, the filled leg left out. After
`2 QAY {101 USD}`, a sale `-2.00 QAY {} @ 240.31 USD` against `480.62 USD`
fills an elided gains leg `-279 USD` (the price widens USD to 0.5), books the
sale `-2`, and is refused `(-0.38 USD)` at 0.005, where the engine filled
`-278.62 USD` and read it clean. A sale split across lots does the same, since
each leg implies its own tolerance: FIFO `-11.5 QAY {} @ 240.31 USD` over
lots `6.000` and `6.00` fills `-2526` and is refused `0.315`. The other way
round, the engine rounds the leg itself, with an uncapped price share
(`-1900` for stock's `-1897` beside LIFO `-4.5 QAY {} @@ 2250 USD`), and
refused that split sale where stock accepts it. So `total-rounding.ts` weighs
a transaction that elides one leg, the account alone, beside a sale whose
booked units differ from the written ones (a whole lot, or a split) with
stock's number for the leg: it reports the residual where stock refuses it
and withdraws the engine's imbalance where stock balances it. `sellgains`
reads stock's number for an elided proceeds leg: `-6.0 QAY {} @ 500.07 USD`
from a `6` lot with the cash leg elided is refused
`(3000.42 USD) vs. (3000 USD)`. Where stock balances a `{}` sale beside an
elided leg, the stream holds stock's number for the leg too (w31-routine/234, "an
elided leg beside a sale whose lot booking picks", below). On 13,500 random ledgers of
whole, partial and split sales at cost (STRICT, FIFO, LIFO, HIFO; `{}` and
`{…}`; `@` and `@@`; an elided gains, cash or fees leg; with and without
`sellgains`, the option, `use_precise_interpolation`, a multiplier and `*` or
own defaults), stock reports 497 imbalances. 496 of them read clean here
before, 3 that stock does not report were raised, and 10 `sellgains` verdicts
differed; every verdict now matches stock. Some `sellgains` messages outside
this rule still print an elided cash leg at the engine's exponent (`57.50`
for stock's `57.5`). The rule costs about 20 ms per 2,000 such sales.

On 4,800 random ledgers of lots and sales written with differing decimals
(STRICT, STRICT_WITH_SIZE, FIFO, LIFO, HIFO and NONE, top-ups, partial,
whole and every-lot sales, `{}`, `{…}` and dated specs, `@` and `@@` prices,
`*` and own defaults), mostly under the option, stock refuses 3,599
transactions: 258 read clean here before and 289 that stock accepts were
refused, and none of either now. On 800 more under `sellgains`, 125 of the
139 ledgers whose errors differed from stock's now match it, and none newly
differs; the other 14 each have an elided gains leg, the second difference
above. Following the lots costs about
15 ms per 20,000 purchases; 10,000 whole sales that each differ add about
10 ms more. `yarn verify:rustledger` pins stock's verdict on each form,
a FIFO split, `sellgains` and both write gates, and fails its raw-engine check
once the engine books a whole lot at the lot's units, the cue to drop the
walk.

## Booking: units left out at a compound cost

A broker fill with the commission folded into the cost basis is written with
its units left out, `Assets:Broker  QAR {10 # 5 USD}` against `-55.00 USD`.
Stock fills them as `(weight − total) / per-unit`, rounds them as any
interpolated number, and books the lot at `per-unit + total / units`:
`5.00 QAR {11 USD}`. The pinned engine refuses the posting ("a compound cost
`{a # b}` can balance at two different units numbers, one positive and one
negative") and leaves its units number empty. Read with `new BigNumber`, that
empty number threw, so one such line failed every read of its ledger (w31-routine/218).

`withStockCompoundUnits` (`interpolation-rounding.ts`, in the `parseableFiles`
chain after `withStockInterpolation`) writes stock's number after the account
when the other postings' text fixes the residual in the cost's currency, so
the balances, BQL and the journal read it. No line moves. Only a positive
number balances once booked, so a sale is left to the engine, and so are a
zero per-unit cost, a total, two such postings and an elided leg. Stock books
the lot without a date; the engine dates it the transaction's day. Where no
posting writes an amount in the cost's currency (cash converted with `@`), the
engine tolerates no residual in it, so rounded or 28-digit units can leave a
dust imbalance that stock's default tolerance accepts.

A posting the engine still cannot fill reads as not booked wherever its error
cannot say which transaction it is (a same-day twin, a plugin's revalidation),
and every reader of a booked number treats the empty one as none. `yarn
verify:rustledger` (`scripts/compound-cost-interpolation.ts`) pins stock's
answers and fails its raw-engine check once the engine fills the units itself.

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
(w6/m14), and `split-total-prices.ts`, which wrote stock's per-unit price over
such a total and booked the source again, is gone. `yarn verify:rustledger`
(`scripts/split-total-prices.ts`) pins stock's answers on the raw engine, the
parse, the journal and BQL.

## Journal: the per-unit figure of a total

Stock divides a `@@` total price by the posting's `|units|` when it parses
it, and a `{{…}}` total cost (or the total a `{per # total}` cost adds up to)
when it books it, in Python's 28-significant-digit context. The pinned engine
divides in `rust_decimal`, which keeps up to 29 digits and at most 28 places,
so a quotient below 0.1 keeps fewer than 28. The journal showed the engine's
figure: `-0.333 AAA {} @@ 5.00 USD` priced `15.015015015015015015015015015`
where stock and Fava read `15.01501501501501501501501502`, `-3 AAA {} @@ 0.10
USD` priced `0.0333333333333333333333333333` where stock reads
`0.03333333333333333333333333333`, and `6 AAA {{10.00 USD}}` cost
`1.6666666666666666666666666667` where stock reads
`1.666666666666666666666666667`, as did every later sale from that lot
(w31-routine/265). Rounding the text cannot restore a digit the engine never kept.

`markStockPerUnitFigures` (`stock-per-unit.ts`) runs at the end of the parse.
A cost is divided again from the `total` the stream carries, and a sale from
such a lot takes the lot's figure. A price that used all of the engine's
precision, but for the trailing zeros it drops, is divided again from the
`@@` line of its transaction's block,
since the stream carries only the per-unit price; a sale split across lots
divides by the line's units, as w31-routine/206 already writes it. Each figure that
differs is marked on its posting, and the marks cross the worker beside the
directives. The journal, account journal, Entry Context, the V1 legacy
journal and the payee and narration templates show the mark. The stream keeps
the engine's numbers: entry IDs hash them, the lots match on them, and
`directiveToText` writes them back for the engine to read, so the plaintext
export keeps them too. Since w31-routine/334 the parse books a lot bought with a
total at stock's figure (next section), so the marks matter for a `@@` price
and a quotient below 0.1. A `@` price, a per-unit cost and a total that divides
exactly read as before, at the engine's spelling (`130.9850` where stock
spells `130.985`). An elided leg keeps the engine's interpolation (see
"Booking: an elided posting's rounding").

Checked against stock 3.2.3's postings on 300 random ledgers of `{{…}}`,
`{per # total}`, `@@` and `@` buys and `@@` and `@` sales: 499 costs and
prices differed, none do now. backend-v2's capital gains read the journal's
cost, so a lot bought with a total now gives the basis `bea report
capital-gains` gives (`413.9999999999999999999999999` for `0.333 AAA {{414
USD}}`, where it read `414`): on those 300 and w31-routine/264's five, every row
equals `bea`'s, where 21 differed. On a
20,000-transaction ledger with 400 `{{…}}` buys, 400 `@@` sales and 400 `@@`
conversions, a parse takes 0.53 s instead of 0.51 s (in process, Node 22).
`yarn verify:rustledger` (`scripts/stock-per-unit.ts`) pins stock's figures
on the journal through the worker, and fails its raw-engine check once the
engine divides as stock does, the cue to drop the rule.

The price `implicit_prices` draws from such a figure is no posting: no
entry ID of a transaction hashes it and no lot matches on it. The engine drew
its own quotient, so after `257.43 QAFXR @@ 356.91 USD` the commodities (MCP,
REST and GraphQL), the journal's `Price` rows and the price map behind
`at_value` and every currency conversion read
`1.3864351474187157673930777299`, where stock, Fava and hosted BQL read
`1.386435147418715767393077730` (w31-routine/377). The same pass gives each drawn
price stock's number in the stream itself (`withStockDrawnFigures` in
`stock-implicit-prices.ts`), matched to its posting by date, currency, quote
and the engine's number; a `{{…}}` cost below 0.1 that a buy draws is matched
the same way. Its entry ID now hashes stock's number, as Fava's does. A
written price keeps its number. A day that writes the engine's very figure
keeps both copies as they were, since which one was drawn cannot be told, and
a drawn price that comes to another drawn one's figure that day goes, as
stock draws a key once a day. The engine also drops the trailing zeros of its
quotient, so a figure of 20 or more digits or places counts as divided:
`714.132 GBP @@ 4.36 USD` read `0.006105313863543434547114539` on the posting
and the drawn price, where stock reads `0.006105313863543434547114539049`.

Against Fava 1.31's `prices()` on 160 random ledgers (one to three files;
lots, `@` and `@@` conversions both ways, written prices, pads), 306 prices in
131 ledgers carried more than 28 digits and 314 differed in value on the 151
clean ones; none do now. What is left differs in trailing zeros alone: the
reverse of a pair of operating currencies, and a total that divides exactly,
at the engine's spelling (`938.020` where stock spells `938.02`). BQL rounds
its cells to 28 digits (w31-routine/117) and, below 0.1, still reads the engine's
figure. `yarn verify:rustledger` (`scripts/stock-per-unit.ts`) pins the
repro on the commodities, the journal and BQL.

## Booking: a lot bought with a total, at stock's per-unit figure

Stock books a lot bought with a total cost (`{{100.00 USD}}`) or a compound
one (`{10.00 # 5.00 USD}`) at the per-unit figure its 28-digit context
divides, `33.33333333333333333333333333` for 3 units, and matches a sale on
that figure, whether the sale writes it per unit or as a total. The pinned
engine booked the lot at its own 29-digit quotient,
`33.333333333333333333333333333`. The journal, BQL and `bea` all show
stock's figure (above, and w31-routine/117), so a sale written at the figure they
show was refused `No matching lot`, previewed `valid: false` on MCP and REST
and was left out of every balance. A sale at the engine's 29 digits, which
stock refuses and every hosted write refuses as too long, booked (w31-routine/334).

`withStockLotCosts` (`stock-lot-costs.ts`) writes each total or compound cost
whose quotient does not end within 28 significant digits as stock's per-unit
figure before the engine reads it, on a buy and on a sale written as a total
alike, keeping its date and label; no line moves. The engine then books the
lot where stock does. A sale at stock's figure books, one at the engine's 29
digits is refused, and `{{T}}`, a date, a label and `{}` book as before. The
journal, BQL and the plaintext export read the figure the engine holds, so
the export reloads in stock. Left as written: a quotient that ends, a
quotient below 0.1, whose 28 digits run past the 28 places the engine holds,
a number left out and a cost stock refuses.

The engine weighs units × that figure whole, where stock rounds each product
to 28 digits: `13 QAW {{7 USD}}` against `-7 USD` is `5E-28` over in the
engine and balanced in stock. `total-rounding.ts` weighs a transaction with a
28-digit cost as stock does and puts stock's verdict and residual in place of
the engine's. `booked-fills.ts` also reads an elided leg beside a cost booked
at 28 digits, written or rewritten, and writes stock's number where the
engine rounds the leg the other way: at a tie (`998.82` where the engine
booked `998.81`), or under `infer_tolerance_from_cost`, where stock reads the
tolerance from the total as written (`42` where the engine booked `41.5`).

Checked against stock 3.2.3 on 1,500 random ledgers that buy with totals,
compound and per-unit costs (with dates, labels and shorts) and sell at
stock's figure, the engine's, a total, `{}`, a date or a label. 486 ledgers
had different errors and 533 different holdings; now 112 and 72. Of the 112,
97 are one refusal stock reports on another line ("Too many missing
numbers"). The other 15 are sales written with a number the engine cannot
hold: 29 digits past its 96-bit mantissa (`83.333333333333333333333333333`),
or 28 places below 0.1. The engine rounds such a number as it reads it, so
the sale matches the lot that stock's exact number misses. Of the 72, 54
differ only past the 20th place, in BQL's `cost()` of a 28-digit lot, which
the engine sums whole where stock rounds each product. On a
2,000-transaction ledger with 1,500 such buys, a parse takes 0.26 s instead
of 0.18 s, most of it one more booking pass for the ties above; the example
ledger, with no total, parses as before (in process, Node 22). `yarn
verify:rustledger` (`scripts/stock-lot-costs.ts`) pins stock's verdicts on
these sales, and fails its raw-engine check once the engine books a total
as stock does, the cue to drop the rule.

## Booking: an elided leg beside a sale whose lot booking picks

Stock fills an elided leg with the residual of the booked postings and
rounds it to twice the tolerance its lines as written imply. Beside a sale
written `{}`, the lot booking picks gives the sale its weight; the `{}` names
no currency, so it widens none, and under `infer_tolerance_from_cost` a
price's share of the tolerance is capped at 0.5. The pinned engine rounds the
leg with an uncapped price share. After `4.5 QAY {101 USD}`,
`-4.5 QAY {} @ 500 USD` against `2249.72 USD` booked an elided gains leg
`-1800 USD` (0.05 × 500 = 25, a quantum of 50) where stock books `-1795`, and
after a `2.00` lot, `-2.00 QAY {} @ 240.31 USD` against `480.62 USD` booked
`-278.62` where stock books `-279`. Both read the ledger clean, so every
balance, BQL query, report and journal line showed a gains figure stock does
not, and nothing said so. `withStockInterpolation` (above) cannot write the
number before booking, because the text does not fix the sale's weight
(w31-routine/234).

`withStockBookedFills` (`booked-fills.ts`) reads the booked stream for each
transaction that elides one leg, the account alone, beside a cost spec with
no per-unit number (`{}`, or a date, label or currency alone). It weighs the
booked postings as stock does (`total-rounding.ts`' weights, 28 digits each),
rounds the residual to the tolerance of the lines as written and, where that
differs from the engine's number, writes it after the account
(`Income:Gains` becomes `Income:Gains  -1795 USD`). The parse books that
source again after the `@@` rewrite above, so the stream, the balances, the
journal and `sellgains` read stock's number, and BQL's probe parse writes the
same leg, so every query does too. No line moves. It reads a ledger whose
entry point sets `infer_tolerance_from_cost`, `use_precise_interpolation` or
any `inferred_tolerance_default` above zero, or that buys a lot with a total
or compound cost: stock weighs a sale from such a lot rounded to 28 digits
where the engine keeps the whole product, which rounds the leg the other way
at a tie (`-444.17` where the engine booked `-444.18`). Elsewhere the engine
fills the leg as stock does. For the same reason the residual beside a
rounded leg can sit either side of the tolerance by its 28th digit, so
`total-rounding.ts` weighs a transaction that elides a leg beside such a cost
as stock does, and withdraws the engine's imbalance where stock balances it.

Stock keeps a currency's own default (`"USD:0.01"`) only for a currency a line
of the transaction names as its units', cost's or price's (`seen_currencies`
in `infer_tolerances`), and a `{}`, a date or a label names none. So with the
other leg elided, the leg is rounded by `*` alone, or not at all; the engine
rounds it by the cost currency's own default. Under `USD:0.01`, after
`14 QAPY {19.2072 USD}`, donating the shares with `-14 QAPY {}` and an elided
`Expenses:Donations` booked `268.90 USD` where stock books `268.9008`, so
`balance … 268.9008 USD` failed on every surface and passed in `bean-check`
and `bea check`; a fee paid in shares booked `7.11` for stock's `7.106664`
(w31-routine/236). The tolerance now skips the own default of a currency no line
names, which also corrects the rule under the options above (`USD:0.01`
beside `use_precise_interpolation` booked `268.90` too). A `{USD}` or a price
names USD, and both sides round by its default. The rule reads the lines as
the author wrote them: the parse books a sale the engine splits across lots
with the cost currency written into its `{}` (w31-routine/202, above), which would
name it, so LIFO's `-10.2 QAY {}` over two lots booked `1216.17` under
`USD:0.01` and `1216` under `infer_tolerance_from_cost`, where stock keeps
`1216.17198`. On 1,000 random ledgers weighted to own defaults, beside `*`,
`use_precise_interpolation` and `infer_tolerance_from_cost`, the 13 whose
legs and BQL sums differed from stock 3.2.3 now match, and none that matched
differs.

Checked against stock 3.2.3 on 13,400 random ledgers of whole, partial and
split sales (`STRICT`, `FIFO`, `LIFO`, `HIFO`) written `{}`, `{USD}`, a date or
a label, with `@`, `@@` or no price, an elided gains, cash or fees leg, lots
bought at a per-unit or a total cost, with and without the option,
`use_precise_interpolation`, a multiplier, `*` or own defaults and
`sellgains`. Of 11,938 such sales, 2,784 booked another number before (9 of
them in the 28th digit), and 15 of the ledgers read another verdict; every
number, every BQL sum and every verdict now matches.
The exponent stock keeps is not always written: an unrounded leg reads
`2654.302` where stock prints `2654.30200`, as an elided leg the engine fills
did before. On a 1 MB ledger of 4,000 such sales the rule costs about 70 ms
on a parse and 120 ms on the first query, which reads the booked stream out
of the engine once; a ledger without one pays a text scan, cached per file.
Since w31-routine/236 a ledger whose entry point sets only a currency's own default
pays the same. `yarn verify:rustledger` pins the leg on the parse and BQL,
and fails its raw-engine checks once the engine fills `-1795` itself, or the
donation `268.9008` under `USD:0.01`, the cue to drop the rule.

## Booking: same-day lots in two files

Stock sorts a day's entries by type and then by line number alone, with no file
name in the key (`entry_sortkey`), and books them in that order. The pinned
engine sorts and books inside `Ledger.fromFiles`, in load order: the entry
point's entries first, then each included file's, depth first. Two purchases
into one account and commodity on the same day, written in two files, are
therefore booked in the other order whenever the file loaded later has its
purchase on a lower line, and a later FIFO or LIFO sale (written `{}`) takes
another lot than `bean-check` and `bea` take. With `lots.bean` (included from
`main.bean`) buying `5 QAVTI {200 USD}` on line 1 and `main.bean` buying
`5 QAVTI {100 USD}` on line 4, both on 2026-03-02, stock's FIFO sale of
5 QAVTI takes the 200 USD lot, leaves `5 QAVTI {100 USD}` and books 500 USD to
`Income:Gains`. The engine alone takes the 100 USD lot and books no gain
(w31-routine/176).

The service keeps the engine's lot: a FIFO or LIFO sale takes same-day lots
bought in different files in include order, and such a ledger is parsed once.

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

Same-day pads in two files are padded the same way (w31-routine/331). Stock's pad
plugin keeps the last pad it meets on an account active, by date and then
line number whatever the file, and pads from it. The engine pads from the pad
it loads last. With `b.bean` (included from `main.bean`) padding `Assets:Cash`
from `Equity:Other` on line 1, and `main.bean` from `Equity:Open` on line 8,
both on one day, stock books the padding to `Equity:Open` and reports the
`b.bean` pad unused; the engine booked it to `Equity:Other`, so both equity
balances were wrong in the journal, the statements and BQL, in either file map
order. A ledger is now booked from the stock-ordered file whenever two files
pad one account on one day and the last pad in load order has another source
account than the last in stock's order. Looking for such days costs one
regular expression pass over each file that holds a `pad`: a 2.1 MB ledger
with 5,000 pads parsed in 0.88 s with it and 0.86 s without (in process,
Node 22). A ledger that has such a day pays one more engine run, as one with
same-day lots does. Twin pads of one source already pad from the right
account, and w31-routine/330 names the twin they come from; of twins on the same line
of two files, the one loaded later is reported used, whatever order the file
map lists the files in. `verifyCrossFilePadSource` pins stock's padding,
unused pad, Entry Context and BQL for both file orders, and fails its "raw
engine still pads from the pad it loads last" check once a bump pads as stock
does.

Same-day balances in two files fill a pad the same way (w31-routine/375). Of two
balances of a padded account in one currency on one day, stock's pad plugin
fills the pad for the first it meets, by line whatever the file (the next,
when that one passes within its tolerance), and the engine for the first it
loads. With `main.bean` asserting `Assets:Cash` at 80.00 USD on line 14 and
an included `stmt.bean` at 180.00 USD on line 1, after a pad and a 20.00 USD
lunch, stock pads 200.00 USD, reads 180.00 USD up to the next pad and fails
`main.bean:14`; the engine padded 100.00 USD, so the journal, the statements,
the trial balance and BQL read 80.00 USD and `stmt.bean:1` failed instead,
with the include above or below the entries. Both already report "Duplicate
balance assertion with different amounts" on `main.bean:14` (w31-routine/193). A
ledger is now booked from the stock-ordered file whenever two files assert
one account on one day in two spellings, some file pads that account on an
earlier day, and its balances in a currency come in another order of amounts
than stock's. Twin balances (`80` and `80.00` alike, whatever their
tolerances) fill a pad alike, and a ledger whose balances sit in one file, or
in two files in line order, stays on the single run. Looking for such days
costs one pass over each file that holds a `balance`: a 1.7 MB ledger of ten
files asserting one account on the same 500 days parsed in 1.09 s with it and
1.07 s without (in process, Node 22). `verifyCrossFileBalancePad` pins stock's
padding, failing balance, BQL and trial balance for both include positions
and a tie on one line under nested includes, and fails its "raw engine still
pads for the same-day balance it loads first" check once a bump pads as stock
does.

Same-day prices in two files are read the same way. The engine lists a day's
`price` lines in load order too, and of two quotes of one pair on one day
Beancount keeps the later line. With `prices.bean` quoting `QAPX 300 USD` on
line 1 and `main.bean` quoting `QAPX 150 USD` on a later line, both on one day,
BQL's `getprice`, `value` and `convert`, and the holdings that read its
`prices` table, took 300 USD where stock takes 150. A ledger whose files quote
one commodity on one day out of stock's line order runs its queries over its
directives re-rendered as one file in stock's order, the stream a ledger with a
`pad` is already queried over (w21/323), as any day in two files out of order
now does ("BQL: a day's entries in two files"). Every surface then reads
150 USD, as the statements and the `commodities` history always did (w31-routine/177).
`verifyHoldingsPriceOrder` pins both layouts.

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

So `readAsWritten` (`parseable-files.ts`) reads each custom `string` value's
escapes as stock does (`custom-strings.ts`), once, straight off the engine's
parse, and the booked block parser does the same so the entry's ID still finds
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
`sorted(set)`. `yarn verify:rustledger` (`scripts/repeated-header-tags.ts`) pins
stock's sets and hashes on the parse, BQL (plain, with a Fava plugin and with a
pad), the journal, the Entry Context and a typed write.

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
reads from the ledger's root, as a path from the root does. `yarn
verify:rustledger` pins stock's files, balances and errors, and fails its
raw-engine check once the engine's `*` stops matching `/`, the cue to delete
the rewrite and this section.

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

Requires Node.js 20.19+, 22.13+, or 24+ and a running Gitea instance. See
`.env.example` for the expected environment variables.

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
- `yarn lint` / `yarn typecheck`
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
without creating a Git commit. A failed refresh keeps the last validated
revision serving. Ledger-authored prices for the same date and pair win.
`MANAGED_PRICE_ORIGINS` lists the origins the service may fetch from and
allows only `https://beancount.io` unless set; set it to an empty string to
disable the feature. The design is recorded in
[ADR 015](../../docs/adrs/ADR015-ledger-managed-price-includes.md).

beancount.io's own feeds need a beancount.io sign-in, which a self-hosted stack
cannot present (every target in `deploy/` and `bex.yaml` sets
`MANAGED_PRICE_GATED_HOST` empty), so each such include reports as unavailable,
with an error at its `include` line. A self-hosted stack can instead list a
feed host it runs in `MANAGED_PRICE_ORIGINS`, serving the same
`/prices/<ALIAS>` price-only format without a sign-in, and include that host's
URLs, or fetch quotes locally with `bea price` and commit them as ordinary
`price` entries.

## Testing

`yarn test` runs the unit suite. It starts no worker thread: under jest the
rustledger worker pool answers each task on the calling thread, through the
handler a worker thread runs (`rustledger-worker-task.ts`), and clones tasks
and replies as `postMessage` does. `yarn verify:rustledger` runs the thread
itself.

A separate parity harness under `parity/` proved endpoint-by-endpoint
equivalence with the Python service during migration; it's retired now that
the Python service is gone, but `parity/COVERAGE.md` is kept as the
historical record.
