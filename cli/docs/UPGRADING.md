# Upgrading bea

Changes that may need something from you when you upgrade, by version. If you
skip versions, read every section after the one you have (`bea --version`).
Everything else that changed is in the
[release notes](https://github.com/bex-co/beancount-io/releases).

## Next release

- **`bea ask` is gone,** with its `ask` extra. Use `bea query` and `bea report`
  for figures, or put your question to your own AI agent with the
  [Beancount skills](https://github.com/bex-co/beancount-io/tree/main/skills).
  Install plain `beancount-io` where you had `beancount-io[ask]`. bea no longer
  reads `ask_history` or `skills/` in its configuration directory
  (`~/.config/bea`), so you can delete both.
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
- **Imports with an `id=` column.** Two rows of one file whose IDs differ are now
  two transactions, even with the same date, text and amount, and also when your
  ledger already has one of them. bea used to stop and ask for `--duplicates`, and
  now writes both, or the one that is missing. So `id=` has to name the bank's own
  reference: if yours is a line number or a running count, take `id=` out of the
  `--csv` mapping. If the file lists pending charges beside posted ones, add
  `status=` with that column's name. Python importers that set `bank_id` need the
  same check. See
  [Duplicate decisions](https://github.com/bex-co/beancount-io/blob/main/cli/docs/IMPORTING.md#duplicate-decisions).
