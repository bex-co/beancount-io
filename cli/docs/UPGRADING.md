# Upgrading bea

Changes that may need something from you when you upgrade, by version. If you
skip versions, read every section after the one you have (`bea --version`).
Everything else that changed is in the
[release notes](https://github.com/bex-co/beancount-io/releases).

## Next release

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
