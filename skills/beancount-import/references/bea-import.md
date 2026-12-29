# CSV import through `bea`

Read beancount-init's `references/bea-cli.md` for root/destination selection,
batch JSON, validation, and resume behavior. The CSV mapper handles simple
cash exports. Use the normalized batch path when it cannot represent the
source: pending/status flags, type-dependent signs, splits, or per-row
categories that a payee rule cannot distinguish.

## Keep the confirmed settings explicit

Set `mapping` to the confirmed `--csv` specification, **including**
`sign=bank` or `sign=ledger`. `bank` keeps the exported signs; `ledger`
negates them. Choose by inspecting the source rows, not the account type or
the option's name. Preserve this decision in the skill's per-source config.

`bea` remembers column mappings but **not the sign** (beancount-init's `references/bea-cli.md`, Version notes).
Pass the full mapping, source `account`, `date_format` (except as
[The date format](#the-date-format) says), `rules`, and `target` on every
preview and apply, including repeat imports. Matching headers alone do not
establish which account a file belongs to.

Set `rules` to the source's durable TOML file under the ledger repository,
for example `import-rules/chase-checking.toml`. `bea` remembers its **path**,
not its contents; if that path disappears, it warns and imports without those
rules. A mistake in the file stops the import (exit 2, nothing written), but
`bea` 0.5.0 and earlier skip a remembered file with a mistake as if it had
disappeared (beancount-init's `references/bea-cli.md`, Version notes), so pass
`rules` on every run. Read it before reuse. For a first preview, a scratch rules file is
fine; show the durable file's proposed contents and create it only after
confirmation, then re-preview using that final path before applying.

Rules are ordered regular expressions, matched against payee, narration and
category. Escape literal merchant names (in single quotes, a backslash before
each `\ . * + ? ^ $ | ( ) [ {`: `'UBER \*EATS'`) and use anchors where needed.
Releases after 0.5.0 name a rule that reads its own text otherwise in `notes`, with
the `match` to write instead; 0.5.0 and earlier say nothing, so compare each row's
`rule` with its text there. A rule
must reproduce the **reviewed per-row categories**; a repeated merchant with
different categories needs the normalized batch path. Matched rows receive
`*`; unmatched rows receive `!` and `Expenses:Uncategorized`. If the source
marks a categorized row pending, use a batch with an explicit `!` instead.
A rule may also set `client` and `project`, which every row it matches
carries as metadata (`bea` 0.3.1 differs:
beancount-init's `references/bea-cli.md`, Version notes).

## A file with no header row

`bea import` refuses a file that starts with its first transaction and prints
a line that maps it by position, such as
`header=none,date=1,debit=3,credit=4,narration=2`. Take the line as a
proposal. Replace each `N` in it by looking at the rows, and settle what the
sentence after it leaves open: which of two columns is money out (swap
`debit=` and `credit=` when the preview shows the signs reversed), whether the
amounts need `sign=ledger`, or whether a column of words needs `direction=`.
Then check the preview against a known purchase and, when the file has a
running balance, against how far that balance moves. `bea` 0.5.0 and earlier
read no such file (beancount-init's `references/bea-cli.md`, Version notes).

## The date format

Set `date_format` to the confirmed `strptime` format of the date cells.
Without it, `bea` picks one reading for a column whose days never pass the
twelfth and only notes the ambiguity.

Leave `--date-format "$date_format"` out of both recipes below only when no
one format reads every row's time of day, or the time ends in a zone name.
No one format reads a fraction written only when it is not zero
(`09:15:00`, then `18:40:12.25`), or an hours-only offset (`-05`, then `-04`
after a daylight-saving change), which no `%z` reads. A zone name after the
time (`10:23:45 EST`, then `EDT` from March, as Cash App writes, or `UTC` on
every row) needs `%Z`, which reads only `UTC`, `GMT` and the computer's own
zone names and keeps no offset, so a typed format reads such a file on one
computer and refuses it on another. A typed format is one exact `strptime`
format and refuses the first row it cannot read. Unset, `bea` reads each
row's time on its own, books the date written in the cell, keeps the time as
`time` metadata (a zone name as its offset: `EST` is `-05:00`), and its
preview notes say to leave `--date-format` unset. It reads `UTC`, `GMT` and
the North American names `EST`, `EDT`, `CST`, `CDT`, `MST`, `MDT`, `PST`,
`PDT`, `AKST`, `AKDT` and `HST`, and refuses any other name (`CET`) at its
row, naming it: the mapper cannot represent that source, so use the
normalized batch path. Check that the preview's `date_format` reads the
date in the confirmed order (its time part spells only the first row's). When
it reads the other order, the mapper cannot represent the source: use the
normalized batch path. Record such a source's `date_format:` for its dates
alone (`%Y-%m-%d`) with `time_of_day: per-row`, and leave the flag out of its
repeat imports too. `bea` 0.5.0 and earlier read no time of day without the
flag (beancount-init's `references/bea-cli.md`, Version notes).

## Preview and duplicate review

Set `export` to the original source file and run:

<!-- recipe: csv-preview -->
```sh
bea --file "$ledger" --json --no-input import "$export" --csv "$mapping" --account "$account" --date-format "$date_format" --rules "$rules" --into "$target"
```

Show the actual previewed amounts, flags, categories, counts, and destination.
If required accounts are blocked, include their opens in the proposal. After
approval, open them, then re-preview. Stop for a material change to the
approved entries or destination and obtain a corrected review before applying.

Read `references/dedup.md` for what CLI duplicate review reports. It does not
implement the skill's **±3-day similar-description** check for legacy manual
entries, and it does not guarantee the Layer 2b transfer-side check or the
Layer 2c cross-source check. Always run those additional checks before approving a CSV batch, even when
`possible_duplicates` is zero. Read the root ledger's postings in the export
date range extended by three days on both ends, including metadata:

<!-- recipe: duplicate-window -->
```sh
bea --file "$ledger" --json --no-input query "SELECT date, payee, narration, position, entry_meta('import-id') AS import_id, entry_meta('import-id-2') AS import_id_2 WHERE account = '$account' AND date >= $window_start AND date <= $window_end ORDER BY date"
```

Compare each surviving candidate with these postings under `references/dedup.md`
Layers 2, 2b and 2c. Show potential matches and ask keep/skip. Neither a match
nor a zero CLI duplicate count is permission to decide silently.

## Apply exactly the approved rows

`--duplicates` chooses one policy for **all** CLI possible duplicates in that
invocation. When all such decisions agree, set `duplicates` to `skip` or
`include`; with none, leave it `review`. After approval, reuse every option:

<!-- recipe: csv-apply -->
```sh
bea --file "$ledger" --json --no-input import "$export" --csv "$mapping" --account "$account" --date-format "$date_format" --rules "$rules" --into "$target" --duplicates "$duplicates" --apply
```

If some rows must be skipped and others kept, or the additional fuzzy pass
finds a row the user skips, do **not** apply the original export with a global
decision. Build the reviewed JSON batch and use the shared batch recipe.
Preserve each included row's original previewed `import-id`, postings and
flag. Do not reimport a filtered CSV: occurrence-based IDs could change when
identical rows are removed. Before retrying, dedup against the current ledger;
`bea add transactions` has no automatic deduplication.

Run `bea --file "$ledger" check` after the write. Repeat previews must use
the same confirmed options and the same additional fuzzy review. Exact
reimports should be no-ops. A manual entry skipped by fuzzy review remains a
review item on subsequent runs unless the user separately authorized adding
its `import-id`; these import commands do not edit existing entries.
