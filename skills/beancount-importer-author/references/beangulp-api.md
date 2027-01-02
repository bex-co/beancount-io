# beangulp v3 — the minimal correct surface

Verify against the installed version before use (`pip show beangulp`; `help(beangulp.Importer)`); this file matches beangulp ≥ 0.2 / beancount 3.x.

## The Importer contract

```python
import datetime
import beangulp
from beancount.core import data

class Importer(beangulp.Importer):
    def identify(self, filepath: str) -> bool: ...        # claim this file?
    def account(self, filepath: str) -> data.Account: ... # filing account, e.g. "Assets:Bank:Checking"
    def date(self, filepath) -> datetime.date | None: ... # file's date (archiving); default: mtime
    def filename(self, filepath) -> str | None: ...       # archive name; default: basename
    def extract(self, filepath, existing) -> data.Entries: ...
```

`extract`'s `existing` is the current ledger's entries — usable for dedup marking; beangulp's own dedup marks duplicates rather than dropping them. Build transactions with `data.Transaction(data.new_metadata(filepath, lineno), date, flag, payee, narration, tags, links, postings)`; amounts via `beancount.core.amount.Amount(D("54.20"), "USD")`; use `decimal.Decimal` via `beancount.core.number.D`, never floats.

## csvbase — the declarative CSV path (prefer this)

```python
from beangulp.importers import csvbase

class Importer(csvbase.Importer):
    date = csvbase.Date("Date", "%m/%d/%Y")
    narration = csvbase.Column("Description")
    amount = csvbase.Amount("Amount")
    order = csvbase.Order.ASCENDING  # or DESCENDING: what the sample shows, see "The order of a day's rows"

    def __init__(self, account, currency="USD"):
        super().__init__(account, currency)

    def identify(self, filepath):
        # narrow: header signature, not just extension; guarded, so another
        # importer's Latin-1 file answers False instead of crashing the runner
        try:
            with open(filepath, encoding=self.encoding) as f:
                return f.readline().strip() == "Date,Description,Amount"
        except (OSError, UnicodeError):
            return False
```

Column descriptors handle parsing/order; `csvbase.Importer` provides `extract` (and emits a `balance` directive when the file has a balance column — `balance = csvbase.Amount("Balance")`). Subclass hooks: `metadata()`, `finalize()` for per-row tweaks (e.g. attach `import-id` metadata from a row's native ID — follow the grammar in beancount-import's `references/dedup.md` so importer output dedups against skill-imported history).

**`metadata()` must extend, not replace, the default** — return `data.new_metadata(filepath, lineno)` updated with your keys. A dict holding only `import-id` drops the `filename`/`lineno` keys beangulp's sorting needs, and every `generate`/`test` run dies with `KeyError: 'lineno'`:

```python
from beancount.core import data

def metadata(self, filepath, lineno, row):
    meta = data.new_metadata(filepath, lineno)   # keep filename/lineno
    meta["import-id"] = "csv:sha256:…"           # then add yours
    return meta
```

**Split debit/credit columns**: there is no built-in that merges two columns (beangulp 0.2 has no `CreditOrDebit`), and `csvbase.Importer.extract` reads a single `amount` field. Declare both columns with `subs={r"^$": "0"}` (an empty cell crashes `decimal.Decimal`) and override `extract` to post the signed difference yourself:

```python
from beancount.core import amount as amount_mod
from beancount.core import data
from beangulp.importers import csvbase

class Importer(csvbase.Importer):  # identify() as above
    date = csvbase.Date("Date", "%m/%d/%Y")
    narration = csvbase.Column("Description")
    debit = csvbase.Amount("Debit", subs={r"^$": "0"})
    credit = csvbase.Amount("Credit", subs={r"^$": "0"})

    def extract(self, filepath, existing):
        entries = []
        offset = int(self.skiplines) + bool(self.names) + 1
        for lineno, row in enumerate(self.read(filepath), offset):
            if not row:
                continue
            signed = row.credit - row.debit   # merge to one signed amount
            meta = data.new_metadata(filepath, lineno)
            meta["import-id"] = "csv:sha256:…"
            entries.append(
                data.Transaction(meta, row.date, self.flag, None, row.narration,
                                 set(), set(), [
                    data.Posting(self.importer_account,
                                 amount_mod.Amount(signed, self.currency), None, None, None, None),
                ]))
        return entries
```

`Column("A", "B")` does **not** express alternate header names in Beangulp
0.2.0. Its getter resolves both columns and passes both values to `parse`;
the base `Column.parse` accepts just one value. A missing name raises before
parsing. For renamed headers, recognize each complete known signature and
map it explicitly to the same logical fields (for example, use positional
descriptors when both accepted signatures preserve column order). Keep
`identify()` narrow and retain old golden files.

## What shares cost

A posting of shares bought or sold names its lot with a `CostSpec` (from `beancount.core.position`), whose six fields are cost per share, total, currency, date, label and merge. Give what the broker's file states:

```python
CostSpec(D("120.00"), None, "USD", None, None, None)         # the cost per share: {120.00 USD}
CostSpec(D("0"), D("2400.00"), "USD", None, None, None)      # the basis of all the shares: {0 # 2400.00 USD}
CostSpec(D("0"), D("2400.00"), "USD", lot_date, None, None)  # the basis, and the day the lot was bought
CostSpec(None, None, None, lot_date, None, None)             # only that day: {2026-01-09}
CostSpec(None, None, "USD", None, None, None)                # "Various" or an empty cell: {} or {USD}
```

- The last form leaves the lots to the account's booking method, which `STRICT` refuses when several lots fit. Never read an empty cell as `D("0")`: that says the shares were free.
- Keep the `D("0")` beside a total. With `None` there, Beancount's printer, which `extract` and the goldens use, writes `{# 2400.00 USD}`, and a sale then takes whichever lot the booking method picks, at another gain than the broker's. So did `bea import` up to 0.6.0.
- Give the lot's date whenever the file has one. A basis is rounded to the cent, so for a part of a lot it can be no lot's exact cost. The date alone finds the lot; after 0.6.0 `bea import` also finds it by the date and the basis.
- On a purchase, do with a fee what the broker does, because a later sale looks for the lot at the broker's basis. Where the basis counts the fee, give the cost with it; otherwise give the fee a posting of its own. If the samples do not show which, ask the user to look up the basis of a past sale or of a lot. The cost and the other postings have to add up to zero.

## The order of a day's rows

Beancount books the rows of one date as they stand. A vest's tax sale or a day trade's sale that stands above its purchase does not load, or is booked as a short with its gain in no report. So `extract()` returns each day's rows in the order of trading. How the sample lists them decides what that takes (a running balance, times or reference numbers show it; otherwise ask):

| The file lists | csvbase | raw Importer, or csvbase with an `extract()` of its own |
|---|---|---|
| the oldest row first | `order = csvbase.Order.ASCENDING` | nothing |
| the newest row first throughout | `order = csvbase.Order.DESCENDING` | `entries.reverse()` at the end of `extract()`; if a row makes several entries, go through the rows backwards instead |
| the newest day first, each day's rows in order | `order = csvbase.Order.ASCENDING` | nothing |

Always set `order`. Without it csvbase compares the first and last date of the first file it reads and keeps the answer for the next ones: it does not reverse a file of one day, and it does reverse the third kind. `order` also picks the row whose `balance` is asserted.

`bea import` keeps the order that `extract()` returns, and reorders a day only where a single order can be right. Beangulp's `extract`, `generate` and `test` do not keep it: they sort by date, and the rows of one date by line number, which undoes the reversal. An importer that reverses needs its own `sort`, which leaves a day's rows as `extract()` returned them:

```python
from beancount.core import data  # at the top of the file

def sort(self, entries, reverse=False):  # in the importer's class
    entries.sort(key=lambda entry: data.entry_sortkey(entry)[:2], reverse=reverse)
```

- Put `sort` into the class that declares the columns: a subclass of a csvbase importer does not inherit them. For an importer that wraps another (`beangulp.Adapter` too), put it into the outer one, the only one Beangulp asks.
- Keep the real line numbers in the metadata. Made-up ones would sort right too, but Beangulp's `; duplicate of FILE:LINE` would name the wrong row.
- Goldens written before you add `sort` go red. Read the diff, in which only rows of one date may move, then `generate --force`.

## Self-test CLI — make every importer its own harness

```python
if __name__ == "__main__":
    from beangulp.testing import main
    main(Importer("Assets:Bank:Checking"))
```

gives the importer file these subcommands (run with the ledger venv's python):

| Command | Does |
|---|---|
| `python imp.py identify <dir/files>` | which files it claims |
| `python imp.py extract <file>` | extraction to stdout |
| `python imp.py generate <dir>` | write golden `<sample>.beancount` next to each claimed sample; `--force` to replace one |
| `python imp.py test <dir>` | re-extract and diff against goldens — the green/red gate |

Golden-file discipline: goldens are *recorded behavior*, not truth — eyeball rows against the raw sample before committing them; `test` then guards every future change (drift repairs must keep old goldens green).

## Multi-importer runner (`import.py`)

```python
import beangulp
from importers import chase, amex

importers = [chase.Importer("Assets:Bank:Checking"),
             amex.Importer("Liabilities:CreditCard:Amex")]

if __name__ == "__main__":
    beangulp.Ingest(importers)()
```

Same subcommands across all importers, plus `archive`. Hooks (e.g. `smart_importer`'s `PredictPostings()`) wrap categorization at this layer — importer code stays category-free.

## Sharp edges

- `identify` over-matching: two importers claiming one file → beangulp errors out; header-signature checks keep claims disjoint.
- Encodings: bank CSVs are routinely `latin-1`/BOM'd — csvbase takes `encoding=`.
- OFX: no csvbase help; raw Importer parsing SGML-ish blocks (see the beancount-import skill's formats reference for the STMTTRN shape); FITID → entry metadata.
- beangulp is beancount-3-only; a user on beancount 2.x needs `beancount.ingest` (different API — flag it, don't mix).
