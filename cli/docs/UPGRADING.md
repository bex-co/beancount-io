# Upgrading bea

Changes that may need something from you when you upgrade, by version. If you
skip versions, read every section after the one you have (`bea --version`).
Everything else that changed is in the
[release notes](https://github.com/bex-co/beancount-io/releases).

## Next release

The first two steps are about `bea update` in scripts and mappings. The others are
only for ledgers with a Python importer (`bea import --config`).

- **Scripts that read the exit status of `bea update` with `OLD=NEW`.** An entry
  that posts to NEW and no longer to OLD is now finished: `update transaction`
  exits 0 (2 in 0.6.0 and earlier), and its row in `update transactions` is
  `unchanged` and no longer rejected. So a mapping can run again until it exits 0.
  If your script took that error as a sign of a wrong row, read the row's `note`
  under `--json`, or `warnings` for a single entry.
- **Mappings with two rows for one transaction.** `bea update transactions`
  0.6.0 and earlier wrote the first and rejected the second. Now both are
  written where they move different accounts, such as
  `Assets:Checking=Liabilities:Card` and `Expenses:Dining=Expenses:Groceries`.
  Where they go against each other, such as one account moved to two others,
  neither is written. If you relied on the first row winning, leave out the
  second.
- **`--ofx` in a ledger that also has a Python importer.** bea now remembers it
  for that bank account: later OFX files of the account are read without the
  importer, also by a scheduled import without flags. 0.6.0 and earlier sent them
  to the importer. The run says so when this changes. To go back to the importer,
  pass `--config` once.
- **Same-day trades from a Python importer that lists the newest row first.** bea
  0.6.0 and earlier wrote a sale above the purchase of the same day. A day trade
  was then booked as a short, and its gain is missing from
  `bea report capital-gains`. New imports are written in the right order. In the
  entries you already have, move the purchase above the sale. Where such an
  import was refused and you recorded an opening lot as the message said, the
  account has those shares twice: delete that opening entry, then move the
  purchase or vest above the sale.
- **Purchases from a Python importer whose cost leaves out a fee or tax,** such as
  1000.00 USD where 1005.00 USD was paid. bea 0.6.0 and earlier put the fee into
  the cost of the shares. Such a purchase is now refused, because brokers differ
  on it. Compare the cost basis of a past sale at your broker with `BASIS` in
  `bea report capital-gains`, or look up one of your purchases in the broker's
  list of lots:
  - **The broker leaves the fee out** (1000.00 USD). Give the fee a posting of its
    own in the importer, and add the same posting, such as
    `Expenses:Fees  5.00 USD`, to the purchases you already have. To find them,
    search your ledger for `{#`, or for `{USD}` and `{}` if the importer gives a
    cost as a Python `int`, `float` or text, or as an `Amount`. Then run
    `bea check`: it names any later entry, such as a split, that still has the old
    cost per share. The gains of past sales are then your broker's.
  - **The broker counts the fee** (1005.00 USD). Give the cost with the fee in the
    importer, and leave the entries you already have. If you import an old file
    again, bea asks about its rows: skip them. But if your importer gives rows an
    ID from the broker, such as `bank_id`, an old sale is a conflict, which stops
    the whole file also with `--duplicates skip`. Then leave the old rows out of
    the file. Or, in each sale that the preview names, change the cost to the one in
    the file, such as `{# 1000.00 USD}` to `{# 1005.00 USD}`.
- **Sales from a Python importer that gives the total cost of the shares.** bea
  0.6.0 and earlier could take them from another lot than the one your broker
  sold, so that `bea report capital-gains` shows another gain. New imports take
  the right lot, or are refused. To check the entries you already have, first
  follow the step above if it concerns your importer. Then search your ledger for
  `{#`. In each sale that has it, compare the number after the `#` with `BASIS` in
  `bea report capital-gains`, added up if the sale has several lines there. Where
  they differ by more than a cent a line, change `{#` to `{0 #` and run
  `bea check`. If it then finds no matching lot, go back to `{#` and add the day on
  which the lot was bought: `{# 2400.00 USD, 2026-01-09}`. Later imports still
  recognize the entry. If your importer gives a cost as a Python `int`, `float` or
  text, or as an `Amount`, such sales have `{USD}` or `{}` instead: write the cost
  per share into them, such as `{120.00 USD}`.

## 0.6.0

- **`bea ask` is gone,** with its `ask` extra. Use `bea query` and `bea report`
  for figures, or put your question to your own AI agent with the
  [Beancount skills](https://github.com/bex-co/beancount-io/tree/main/skills).
  Install plain `beancount-io` where you had `beancount-io[ask]`. bea no longer
  reads `ask_history` or `skills/` in its configuration directory
  (`~/.config/bea`). You can delete `ask_history`. `skills/` holds the skills you
  wrote yourself: to keep using one, move its folder to where your agent looks
  for skills (`~/.claude/skills/` for Claude Code).
- **Scripts that read `BEA_TOKEN`.** bea still uses `BEA_TOKEN` for its own
  requests, but no longer passes it to the programs it starts: plugins,
  importers, ingest scripts, price sources, and the `uv`, `pipx` or `brew` that
  installs the engine or runs `bea upgrade`. If one of yours calls Beancount.io
  itself, put its token in a variable with another name, such as
  `MY_BOOKS_TOKEN`, and read that name in the script.
- **Python importers.** `bea import` no longer picks up an `importers.py` beside
  your ledger on its own, or an importer that 0.5.0 or earlier remembered. Name
  it once for each ledger, with
  `bea import statement.csv --config importers.py`. After that run succeeds, bea
  remembers it. Do this before a scheduled import runs: until then bea reads CSV
  and OFX files with its built-in import, or stops and asks for what is missing.
- **`bea ingest` without `--config`.** It now looks for `ingest.py` only beside
  your main ledger file, not in the folder you run it from. If yours is
  somewhere else, name it: `bea ingest extract --config ingest.py downloads/`.
- **Bank files that `bea import` read wrongly.** 0.5.0 booked every row as money
  in when a file has no minus signs and says the direction in a column of
  `OUT`/`IN`, `支出`/`收入`, `Soll`/`Haben` or `S`/`H`, as exports from Wise, Alipay,
  WeChat Pay and Volksbank can. bea now stops on such a file until you add
  `direction=` with that column's name to `--csv`; after one successful import it
  remembers. First delete the wrong entries that the file still covers, because
  the import adds the right ones, and correct older ones by hand. From a
  brokerage OFX file 0.5.0 took the deposits and left out the trades without
  saying so. bea now refuses the file: import it with a Python importer.
- **PayPal files with `Memo` rows.** An authorization or an invoice you sent moves
  no money, but 0.5.0 booked it as a payment of its own unless the mapping had
  `direction=`. bea now stops on such a file, also with a mapping it remembers,
  and prints the `--csv` line that leaves those rows out, with
  `direction=Balance Impact` added. Run that line; after one successful import
  bea remembers it. Then delete the entries that 0.5.0 made from `Memo` rows. The
  real payments can stay: bea recognizes them.
- **Amount columns that name a currency,** such as `Amount (EUR)`. Unless the
  account was open for EUR alone, 0.5.0 could book those amounts in your
  account's or ledger's own currency, such as USD. bea now stops on such a file,
  also with a mapping it remembers, and prints the `--csv` line with
  `currency=EUR` added. If your account is not open for EUR, first add EUR to its
  `open` line, or import into an account that is open for it, as the message says.
  Before you run the line with `--apply`, delete the entries that this file made
  in the wrong currency, or both stay in the ledger.
- **Card files that list purchases as positive,** as Amex, Discover and Apple Card
  exports do. 0.5.0 booked each purchase as a payment, and each payment as a
  purchase. bea still does, but now asks about it in a note. If the note is right,
  delete the entries already made from the file and import it again with
  `--csv sign=ledger`. bea remembers that for this file only, so pass it with each
  new one, also in a scheduled import.
- **Files with a fee column.** bea books the amounts without the fees, as 0.5.0
  did. When the file's own balance shows that the fees come on top, as in a
  Revolut export, a note now gives the total still to be booked. Add those fees,
  and the ones from earlier files, by hand.
- **Numbers such as `0,250`.** `bea add` in 0.5.0 read `0,250 BTC` as 250 BTC. It
  now refuses the number and names the one to write, `0.250`. Change scripts that
  pass such numbers, and look in your ledger for amounts 1,000 times too large.
- **Imports with an `id=` column.** Two rows of one file whose IDs differ are now
  two transactions, even with the same date, text and amount, and also when your
  ledger already has one of them. bea used to stop and ask for `--duplicates`, and
  now writes both, or the one that is missing. So `id=` has to name the bank's own
  reference: if yours is a line number or a running count, take `id=` out of the
  `--csv` mapping. If the file lists pending charges beside posted ones, add
  `status=` with that column's name. Python importers that set `bank_id` need the
  same check. See
  [Duplicate decisions](https://github.com/bex-co/beancount-io/blob/main/cli/docs/IMPORTING.md#duplicate-decisions).
- **Reports over more than one currency.** Income and expenses are now valued at
  the price on each entry's own date, not at the period's last price, so past
  figures can change. An entry dated before its currency's first price now stops
  `bea balance` and the overview, income statement, balance sheet and trial
  balance with exit code 1. The message names the currency and the dates: add a
  price on or before the first one, as in
  `bea add price --date 2026-01-05 --currency EUR --amount "1.05 USD"`, or pass
  `--allow-errors` to leave those amounts unconverted.
- **Scripts and importers that record share trades.** Where an account holds a
  share at cost, bea now refuses to add a purchase, sale or transfer of it that
  states no cost, also with `--allow-errors`: Beancount would book it beside the
  lot, with no gain. Write a purchase as `10 AAPL {120 USD}`, and a sale as
  `-2 AAPL {} @ 120 USD` with a posting to an income account for the gain. The
  message gives the form for your entry, transfers included. The same goes for
  goods that a customer returns, also after the last one was sold: write them with
  the cost and date of the lot they left. Entries already in your ledger still
  load.
- **Scripts that read report output.** Read CSV columns by name, not by position:
  `bea report capital-gains` has a new `label` column after `acquired`, and
  `bea report register` has `cost_label` after `cost_date` and `checked` at the
  end. In `--json`, `balance_signs` is now `gain_signs` in capital gains and
  `actual_signs` in budget. `bea --json list transaction` gives `null` as the
  `date` of a cost whose entry states none; that lot has the entry's own date.
- **A Beancount.io server of your own.** bea now sends a login only to the server
  that issued it, and takes one saved by 0.5.0 or earlier for beancount.io's, so
  cloud commands stop with exit code 3 until you log in again. Upgrade the server
  first, because an older one cannot complete the new login. Then set both
  `BEA_API_URL` and `BEA_DASHBOARD_URL` to it and run `bea cloud login`. `BEA_TOKEN`
  still works there without a login.
