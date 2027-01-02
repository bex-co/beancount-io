# `bea-engine` — the Beancount.io engine helper

`bea-engine` is an independently invocable command-line program that performs
the ledger operations which require Beancount. It is the Beancount side of the
[ADR014](../../../docs/adrs/ADR014-cli-beancount-parity.md) process boundary:
the helper and vendored Fava sources ship as internal resources in the single
`beancount-io` distribution. The frontend adds their resource directory to
`PYTHONPATH` only for a child process using the managed upstream environment.
It never imports the helper in its own process.

## Running it

Customers use `bea`. In a development checkout, the helper protocol can also
be exercised directly with `PYTHONPATH=src uv run python -m bea_engine`.
There is no separately installed `bea-engine` executable or helper distribution.
The documented argv and JSON interface below remains the subprocess contract.

## I/O contract

**Input** is argv plus the files it names. Ledger paths may be relative — the
helper resolves them, because Beancount's loader asserts on a relative entry
path and resolves every `include` against it. The helper reads and writes only
the paths it is given, inherits the caller's working directory, and never
prompts: there is no interactive mode and no terminal detection.

Arguments too long for a command line (a large piped query, a folder of
thousands of files to format) arrive another way: the whole command line is
`--arguments-on-stdin`, and the first line of stdin holds the real arguments as
one JSON array of strings. They are parsed exactly as argv would be, and the
rest of stdin is still the command's own (`--request -`). The frontend switches
to this once the arguments pass a few KiB, far below any system's limit.

**stdout** carries exactly one JSON object per invocation and nothing else.
While a command body runs, descriptor 1 points at stderr, so a ledger plugin
or importer that prints cannot corrupt it:

```json
{"engine": "0.1.0", "command": "check", "ok": true, "data": {"valid": true, "errors": []}}
```

A failure uses the same envelope rather than a different stream, so a caller
reads and parses once without having to know the outcome first:

```json
{"engine": "0.1.0", "command": "check", "ok": false,
 "error": {"category": "validation", "message": "main.bean: 2 error(s).",
           "details": ["main.bean:3: Transaction does not balance: ..."], "exit_code": 1}}
```

`data` is per-command; `engine`, `command` and `ok` are always present, and
exactly one of `data` or `error` accompanies them.
Argument-parser refusals, including unknown commands, answer with
`command: "usage"`, a `usage` error, and exit 2 before any command body runs.
A writer that produces no envelope still has an unknown outcome, even at
exit 2: a plugin may have changed files before exiting with that status.

**stderr** is unstructured diagnostics — progress notes, loader warnings, and
whatever the engine's own dependencies print. It is never parsed and never
carries the result. A line opening with `bea-engine-notice: ` is one the
frontend shows while the command is still running — a writer queued behind
another write says so that way — instead of holding it for the end.

**Exit codes** repeat what the envelope says, so a shell caller needs no JSON
parser. They are the frontend's `cli.errors` codes, which lets `bea` pass a
category through instead of translating between two tables:

| code | `category`   | meaning                                        |
| ---- | ------------ | ---------------------------------------------- |
| 0    | —            | success; `ok` is true                          |
| 1    | `validation` | the ledger does not load, or a write is invalid |
| 2    | `usage`      | bad arguments, or a missing/unusable ledger    |
| 3    | `auth`       | the filesystem refused: a read-only ledger, an unwritable destination |
| 4    | `conflict`   | something else changed the ledger while the operation ran |

A failed write that had already applied part of its work adds `result` to the
error, holding the same fields the successful answer would have: a batch that
appended three of five rows says which three. It is the one thing a caller
cannot recover by rereading the ledger. An `import` whose importer raised uses
it for `importer_output` alone — what the importer printed before it failed.

Amounts are strings in JSON, never floats: every consumer of this envelope is
doing money arithmetic, and a float would silently round.

## Commands

| command                             | answers                                                    |
| ----------------------------------- | ---------------------------------------------------------- |
| `describe --file PATH... [--withhold-encrypted]` | `{"root", "root_encrypted", "files", "encrypted_files", "operating_currencies", "open_accounts", "unlisted", "plugins", "errors", "beancount_version", "included_by"}` for `bea init --existing`; `encrypted_files` are the encrypted ones of `files`; with `--withhold-encrypted`, `unlisted` counts the `files`, `operating_currencies`, `open_accounts` and `plugins` only an encrypted file declares, and nothing else in the answer, a refusal or a plugin's output quotes one; `included_by` names the roots that include the file and define what it reads, encrypted ones in its folder and above included (empty for a root); several `--file` are a folder's candidates, and the answer describes the one none of the others includes, or is `{"roots", "included_by"}` when several are left; exit 2 when gpg cannot decrypt a file that may include the ledger; each plugin has its `file`/`line`, whether it `loaded`, its `source` (`beancount`, `beside-ledger`, `package`), whether it `needs_pythonpath` (it is beside the ledger and no `insert_pythonpath` option loads it), and as `import_cause` why a module that was found failed to import, else null; each error is `{file, line, message, option}`; never fails for ledger errors |
| `check --file PATH`                 | `{"valid": true, "errors": []}`; with `--documents-only`, a failed plugin, a `custom` with no values, an include that matches no file, one that loads a file twice, a `pushtag`/`pushmeta` never closed, a missing `option "documents"` folder or misdated file in one, a failed `check_closing` assertion, or an error `bean-check` cannot print answers `{"valid": false, "errors": [...], "plugin_failures": [...], "valueless_customs": [...], "include_errors": [...], "unclosed_pushes": [...], "line_zero_errors": [...], "unprintable": []}` |
| `query --file PATH --query BQL`     | the query's columns and rows, numbers exact |
| `list --file PATH --type TYPE`      | `{"items": [...], "truncated": false, "errors": []}`       |
| `add --file PATH --type TYPE --request JSON` | `{"written": 1, "directive": {...}, "warnings": [], "target": "..."}` |
| `append --file PATH --text TEXT`    | raw directive text: dry-run token or `{"written", "target"}` |
| `syntax PATH...`                    | `{"files": {path: [errors]}}`, per-file syntax errors       |
| `plaintext --file PATH`             | `{"files": [path, ...]}`, the whole include graph; exit 2 naming an encrypted file in it, with nothing decrypted or loaded (`bea doctor roundtrip`) |
| `format PATH... [--in-place]`       | `{"changed": [path, ...]}` — locked, atomic in-place writes |
| `format --render PATH`             | `{"text": "..."}` — same formatting for a file or `-` for stdin |
| `shell --file PATH`                 | interactive query streams (see below)                     |
| `source-shell SOURCE`               | native Beanquery streams, with input-file protection      |
| `source-query SOURCE BQL`           | one native query's rendering; exit 2 on a usage error     |
| `report --file PATH --kind KIND`    | one financial report (trees, series, valuation metadata)   |
| `balance --file PATH [ACCOUNT...]`  | filtered balances or the trial balance                     |
| `init --file PATH --currency CCY --date DATE` | starter ledger creation                          |
| `import --file PATH --source PATH`  | CSV/OFX/Beangulp extract, dedup preview, optional append   |
| `importer-recognizes --config PATH --source PATH` | `{"recognized": true}`: whether an importer of the configuration recognizes the export; null when the configuration cannot say, because it does not load or an `identify()` raises. No ledger is read |
| `remembered-accounts --file PATH --account NAME...` | `{"complete": true, "accounts": {name: {"opened", "closed", "held_by"}}}`: whether the ledger opens the accounts import memory names, and which accounts hold the entries imported into one it does not; `complete` is false when part of the ledger was not read |
| `update --file PATH --type TYPE --request JSON [--into PATH] [--apply]` | rewrite entries in place: a preview diff, or the write |
| `version`                           | `{"version": "0.1.0"}`                                     |

`shell` and `source-shell` are exceptions to the envelope contract: a terminal session
cannot be summarised in an envelope, so it streams and answers with its exit
status. `source-query` streams the same way, because native `--source` output
is upstream's rendering rather than bea's envelope; a missing stored query or a
dropped statement tail still exits 2.

### `list`

`--type` is one of `transaction`, `open`, `close`, `balance`, `pad`, `price`,
`commodity`, `note`, `event`, `document`, `custom`. `--limit` (default 50)
bounds the answer and `truncated` says it cut something off. `--from-date` and
`--to-date` bound the dates; `--account` is a case-insensitive substring on the
types that name an account and `--currency` an exact match on the ones that name
a currency. `--newest` takes the most recent rows of any type rather than the
earliest. Transactions additionally take `--flag`, repeatable `--search`,
`--tag` and `--link`, and `--details` to add a `rendered` array of Beancount
syntax.

Unlike `check`, a ledger that fails to load still answers: the load errors come
back in `errors` alongside whatever was readable. Whether a partial listing is
acceptable depends on who is asking, and only the caller knows that.

### `add`

`--type` is one of the `list` types, plus `transactions` for a batch. The
directive itself is `--request JSON`, or `--request -` to read that JSON from
stdin — which is what a batch needs, since a few thousand rows do not fit in an
argument list.

The request holds what a person typed rather than a pre-parsed directive,
because reading a posting, a balance tolerance or a typed metadata value is
Beancount's job:

| `--type`       | request fields                                                                             |
| -------------- | ------------------------------------------------------------------------------------------ |
| `transaction`  | `date`, `postings` (native syntax, e.g. `Assets:Stock 2 AAPL {100 USD}`), `flag`, `payee`, `narration`, `tags`, `links`, `meta` (`"key:value"` strings) |
| `transactions` | `rows` (an array of transaction objects), `partial`                                        |
| `open`         | `date`, `account`, `currencies`                                                            |
| `close`        | `date`, `account`                                                                          |
| `balance`      | `date`, `account`, `amount` (`"1538 ~ 1 EUR"`), and optionally `pad_from` + `pad_date`      |
| `pad`          | `date`, `account`, `source_account`                                                        |
| `note`         | `date`, `account`, `comment`                                                               |
| `event`        | `date`, `type`, `description`                                                              |
| `price`        | `date`, `currency`, `number`, `amount_currency`                                            |
| `commodity`    | `date`, `currency`                                                                         |
| `document`     | `date`, `account`, `filename`, `tags`, `links`                                             |
| `custom`       | `date`, `type`, `values` — each `{"kind": ...}` where kind is `text`, `number`, `amount`, `account`, `bool` or `date` |

Nothing is written unless the whole ledger still loads with the directive in it,
so a rejected write leaves every byte in place. `--allow-errors` accepts
semantic errors — a failing assertion, an unknown account — but never invalid
syntax and never an inactive pad account. `--into PATH` writes to an included
file, resolved relative to the root ledger.

### `update`

`--type` is `transaction` (one entry) or `transactions` (a batch of rows).
The request names its entry with `id`, in one of four forms:

- an `import-id` metadata value, which every bea import stamps, or the
  `import-id-2` a transfer merged from two statement rows keeps for the
  second row (beancount-migrate's pairs);
- a `ref` metadata value, which bank importers use;
- a bank ID: a `bank_id`, `fitid`, `transaction_id`, or `imported_id`
  metadata value, the bank's own transaction ID that bea's import keeps
  beside the `import-id` it derives from it (`bank_id: "TX-1001"` beside
  `import-id: "bank:TX-1001"`);
- `file:line`, the entry's header line, which names the entry outright. A
  relative `file` is read from the working directory and then from the
  root's folder; when both name a file, the one the ledger loads wins.

An `import-id` (either key) always wins when a `ref` or a bank ID elsewhere
spells the same value, and a `ref` wins over a bank ID. A value shared by
two entries (for an import-id or a bank ID, under one key or two) is refused
as ambiguous (naming each `file:line` so the caller can pick one), and an
unknown value as not found; both are `usage` failures and both change no
bytes. Only entries written in a ledger file resolve — a plugin-synthesized
row has no source lines to rewrite.

An explicit `--into PATH` constrains the entries to their existing file,
resolved relative to the selected root's directory. It skips automatic root
discovery while retaining whole-root lookup and validation. It never moves
an entry, creates a file, or disambiguates duplicate ids; a batch row whose
source file does not match is rejected through the normal per-row path.
Without an explicit selection, automatic root routing does not restrict
which included file may hold the entry.

The request changes the entry with `account`, `flag`, `tags`, or `narration`
(or `--request -` to read the JSON from stdin). A bare `account` retargets the
review queue's leg — the unique posting to the holding account (`<expenses
root>:Uncategorized`, normally `Expenses:Uncategorized`), or the only posting
when the entry holds one — and `OLD=NEW` retargets every posting at OLD.
An `id` written as `file:line` on a posting line speaks for that leg: when
the entry posts to the account being retargeted (OLD, or the holding
account for a bare one) more than once and the line is one of them, only
that posting moves, and when the line already posts to the new account,
nothing does. Nor does `OLD=NEW` move anything in an entry that posts to NEW
and not to OLD, as the move leaves it: `warnings` says so, since a wrong `id`
or OLD can read alike, and the request's other fields are still applied. An
entry with neither is a `usage` failure, and so is an OLD that is no account
of the ledger but nearly the name of another one in the entry. Accounts are
matched as the entry's posting lines write them,
since those are the lines rewritten: a plugin that renames a posting's account
(a payee categorizer, `rename_accounts`) does not hide the written name, and
an OLD that only the plugin's reading holds is refused naming the line and
the account it writes. When the plugins read a retargeted line as another
account after the edit, `warnings` says so. Only the
entry's own lines are rewritten: its header line for a flag, narration, or
tags, its posting lines for an account retarget. Indentation, amounts, and
alignment stay byte-identical. No line is added. A new narration is written on
one line, so the lines that the old one ran on over are removed and every line
below moves up.

Without `--apply` the command previews: it answers `{"id", "target",
"lineno", "diff", "written": 0, "warnings"}` and writes nothing. `--apply`
validates the rewritten file as a whole — the write is refused when the ledger
would no longer load, like `add` — and installs it through the same locked,
atomic replace, answering `"written": 1`. An edit that lands while the write
runs is refused as `conflict`. A request that changes nothing answers
`"written": 0` with `"noop": true`, in preview and `--apply` alike.

`lineno` and the lines in `warnings`, `reason` and `details` are those of the
file as it stands after the answer: as written, or unchanged in a preview and
after a refusal. In a batch that writes some of its rows they are those of the
file with these rows in it.

`--type transactions` carries `rows` of the single-row shape, plus an optional
`form`: `"json"` (the default) or `"csv"` when the rows came from a CSV
mapping. The form changes only wording: a CSV row that changes nothing is told
to fill its account or flag cell, the only cells CSV carries, rather than to
pass `tags` or `narration`, and a refused apply's example row is a CSV row
rather than a JSON object. The batch answers one
JSON object per row: `{"rows": [{"row", "id", "status", ...}], "diff", ...}`,
where a row is `ok` (with its `target`, `lineno`, `changes`, and own `diff`),
`unchanged` (it already matches), or `rejected` (with a `reason`). An `ok` or
`unchanged` row whose OLD the entry does not post to, as when the mapping ran
before, has a `note` that says so.

Rows that name one entry, by any of its ids, are one change to it. Each is
read against the entry as it was before the run, whatever their order, and
they write together where they move different postings and at most one of them
asks for a flag, tags or narration, or they all ask the same. Such rows share
the entry's `target` and `lineno`. Rows that go against each other, or that
only together leave the ledger invalid, are all rejected; so are rows that the
same request sent again would find unfinished, as `A=B` beside `B=A`, unless
each `id` is the line of its own posting. Where one row is wrong by itself the
others are written, and its `reason` names them. A row naming an entry whole
beside rows that name legs of the same OLD is rejected with the legs no row
names yet, and one that repeats another row is rejected.

`ready`, `unchanged`, `rejected` and `written` count rows, so when two rows
name one entry, a rejected one included, a refused apply's message counts rows
too and names the transactions written:
`Updated 2 of 3 rows (1 transaction); 1 row was rejected.`
Unlike `add
transactions`, there is no `--partial`: valid rows always write and rejected
rows never abort them. The exit status is still 1 whenever any row was
rejected — the documented partial-failure code — with `written`, zero-based
`written_rows` and `rejected_rows`, and `unchanged_rows` in the result, as
`add` reports. A preview answers every row's status with exit 0 even when some
are rejected, so the caller can fix the mapping and preview again.

A write that changes the gain of a sale the ledger already has, as a purchase
dated before one does under `FIFO`, goes through, and `warnings` says which
sale, from what gain to what, and the line that keeps the old one: `In place of
FILE:LINE, write:` and each line to write are items of their own. `append`,
`update` and `import` (in `validation_warnings`) say it too, and so do their
previews. The comparison loads the ledger again only where the write reaches an
older sale, and a write never fails for it.

Two answers are not a plain append. A `price`, `balance`, `open`,
`commodity`, `close`, `pad`, `note`, `event`, `document` or `custom` that the
ledger already records exactly answers
`{"written": 0, "duplicate": true, "source": {...}}` and touches nothing; a
fresh write of one of these answers `"duplicate": false, "source": null`. A
`document` whose file the root's `option "documents"` folder already lists for
that account and date answers the same way, its `source` the option's line
with `"option": "documents"`; with tags or links it is a usage error. For
`price` and `balance`, `--strict-read` makes it refuse a ledger that does not
load instead of reporting the errors in `ledger_errors`. A `balance` with `pad_from` writes both
directives atomically and answers `{"written": 2, "directive": {...}, "pad": {...}}`:
the assertion and the inserted pad in the `list balance`/`list pad` model
shape. Every other `balance` answer carries `"pad": null`.
`pad_date_explicit` records whether the caller supplied the pad date, so a
refusal can distinguish changing `--pad-date` from moving a derived date with
the balance. It defaults to false when omitted.

```zsh
bea-engine add --file main.bean --type transaction --request '{
  "date": "2026-01-02", "narration": "Coffee",
  "postings": ["Expenses:Coffee 4 USD", "Assets:Checking"]}'
```

### `append`

Raw Beancount directive text, for a caller that has no typed `add` request.
`--text` is the directive (or `-` for stdin). Configuration
directives (`option`, `plugin`, `include`, push/pop tag/meta) are refused;
everything else must parse as at least one dated entry and leave the whole
ledger loadable, same atomic rule as `add`. A `balance` that only a `pad` makes
hold is judged as `add` judges it: refused with the directive to propose
instead, or written with a line in `warnings`.

`--dry-run` validates without writing and answers
`{"count": N, "target": "...", "warnings": [], "token": {path: digest, ...}, "text": "..."}`,
where `text` is the lines the commit will append, aligned as written.
A later call with the same `--text` and that `--token` commits, or answers
`conflict` if any file in the include graph changed — which is how the
frontend's write confirmation still detects an edit made while the user was
deciding.

```zsh
bea-engine append --file main.bean --text - --dry-run <<'EOF'
2026-01-02 * "Coffee"
  Expenses:Coffee 4.00 USD
  Assets:Checking
EOF
```

### `import`

Three ways to feed one export file into the same dedup preview, of
which each run picks one:

- `--csv MAPPING --account ACCOUNT`: a CSV file with a column mapping;
- `--ofx --account ACCOUNT`: an OFX/QFX file, parsed by the OFX importer
  beangulp ships as an example — no Python importer of your own;
- `--config FILE`: a Python file of Beangulp importers.

The preview answers one row per extracted entry — status, reason,
import-id source, and entry text — plus ready/written counts, validation
errors and warnings, and the unified diff of what `--apply` would write.
Exact import-id matches are always skipped; `--duplicates` only decides
possible (fingerprint) matches. `--rules` and `--default-account`
categorize the `--csv` and `--ofx` rows no rule matches, which otherwise
post to `<expenses root>:Uncategorized` with flag `!` for review.

`--ofx` needs the `beangulp` engine feature (`bea engine enable
beangulp`). Each statement row posts its amount to `--account` with the
sign the file states, dated per DTPOSTED. A row's FITID becomes
`import-id: "ofx:<FITID>"`; a row without one gets an `ofx:sha256:`
content-hash import-id and a preview note saying so. A file mixing
several ACCTID values is refused — import one account per run, or use
`--config` with one importer per account — as is a file holding no bank
or credit-card transactions. A file holding an investment statement
(`INVSTMTRS`) is refused too, even when its cash transfers carry
bank-style `STMTTRN` rows: investment statements need a Python
importer. Ledger balances are ignored: no `Balance` directive is
emitted.

## Licensing

This distribution uses Beancount (GPL-2.0-only) and carries the vendored Fava
subset, so it ships and retains `NOTICE.fava` alongside this code. The frontend
keeps its MIT license and its optional Apache-licensed AI SDKs, which are
deliberately absent from the engine's dependencies.

## Managed price context

The frontend reads cloud credentials and passes `BEA_MANAGED_PRICE_TOKEN` or
a token-free `BEA_MANAGED_PRICE_AUTH_ERROR` state in the child environment:
`BEA_TOKEN` only while `BEA_API_URL` names the managed API, otherwise a stored
login the managed service issued. Under another server it also sets
`BEA_MANAGED_PRICE_OTHER_SERVER=1`, and a refused fetch's login advice then
points to a beancount.io login instead of that server's credentials.
`python -m bea_engine` moves the bearer from the environment into
`price_credential` before it runs any command, so plugins, importers and the
programs they start do not inherit it. `BEA_TOKEN` itself never crosses.
The helper does not import frontend credentials or settings. The fetcher sends
the bearer only to exact HTTPS `beancount.io/prices/<ALIAS>` requests and
refuses redirects; custom allowlisted origins receive no bearer. Offline loads
do not fetch, and missing login never affects ledgers without managed includes.

`price-refresh` resolves every source with strict enforcement deferred to the
frontend, returning `sources`, `changed`, `errors`, and `strict_prices`. The
frontend returns a validation error with `result.sources` and `result.changed`
if any source fails, or a strict refresh remains stale. Offline refresh is a
usage error before any refresh-window mutation. Reports carry `price_sources`
from the same load through the internal `bea_managed_price_sources` option.

A load of a ledger that declares a plugin records, under the internal
`bea_held_back` option, the written directives its plugins dropped, each with
the plugin that dropped it (`managed_load._HeldBack`). It travels in the load
cache, so `list --on-disk`, `update --id` and write validation name a line no
loaded entry holds instead of losing it. The same load records, under `bea_rewritten`, the
written form of each directive a plugin edited at its own location and date (an
amortized first month, a categorized leg, a linked document), as booking handed
it to the plugins, whether the plugin returned an edited copy or changed the
directive it was given. A directive that several loaded entries claim, such as
an edited entry and its copy, is recorded too, even when one of them is
unedited. `list --on-disk` answers those rows and filters them in that form,
one row for each directive. Plain `list` uses the record to choose which loaded
entry stands for the line, and marks the others `generated`
(`ledger.reader.told_apart`). `update --id` still counts only the entries at a
shared line that the line itself spells, and so does `import` when it looks up a
stable ID. By content, `import` compares a row with the written form of each
transaction in either record (`ledger.reader.written_forms`), once for each line,
except a forecast's template (`importing._is_schedule`).

Beancount asks a plugin for errors with `source`, `message` and `entry`, and
checks none of them. Every load completes an error that lacks one, as it leaves
Beancount's loader (`managed_load._complete_errors`), so no reader has to ask
whether a field is there. One with no line of its own, nor of an entry it
names, is put at the `plugin` line that returned it and names the plugin.
`check --documents-only` lists in `unprintable` the forms, `text` and `json`, in
which stock `bean-check` would end in a traceback on such an error. `bea check` then lists the errors
itself or, given bean-check's own options, runs the engine's `bean-check`.

The internal `bea_returned_errors` option records which plugin returned which
of a load's errors. A refused write reads it (`managed_load.returning_plugins`)
to name the plugin that refuses the new entry; Beancount's own validation and
booking, and the `beancount.ops` passes it runs as plugins, are never named.
