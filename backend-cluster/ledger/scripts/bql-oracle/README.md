# BQL oracle corpus

The corpus holds what **stock beanquery 0.2.0** answers to the queries in `queries.json`. Two scripts read it:

- `yarn compare:bql-oracle` replays the queries through `LedgerShellService.queryShell` — the service the REST, GraphQL and MCP query tools share — and lists every query answered otherwise. It is a report, not a gate: the service serves the engine's answers and does not rewrite them to match stock, so about half of the queries differ, no difference fails it, and neither CI nor `yarn verify:rustledger` runs it. Run it by hand, for example before and after an engine bump, to see which answers move. The differences users meet are in the [ledger README](../../README.md#bql-answers-that-differ-from-stock).
- `yarn verify:rustledger` compares the hosted reports with the corpus ([below](#report-oracle-w23-routinem41)), and that is a gate.

| File | Role |
| --- | --- |
| `queries.json` | The query list: `id`, `ledger` (a file under `fixtures/`), `source` (the note that motivated it), `query`. |
| `fixtures/*.bean` | The ledgers the queries run on. |
| `bql-oracle.json` | Stock beanquery's answers, generated and checked in. |
| `generate-bql-oracle.py` | Regenerates `bql-oracle.json`. |
| `bql-oracle-compare.ts` | The pure comparison and allowlist logic. |
| `replay-bql-oracle.ts` | The comparison behind `yarn compare:bql-oracle`. |
| `report-cases.json`, `report-allowlist.json`, `replay-report-oracle.ts`, `report-oracle-compare.ts` | The report oracle, called from `scripts/verify-rustledger.ts`. |

## Offline by design

Stock beanquery reads a local ledger loaded by `beancount.loader` and has no data source of its own. The managed price feed (`include "https://beancount.io/prices/..."`) is resolved by the `bea` CLI outside beanquery, so it never reaches the oracle. Keep it that way:

- Fixtures use literal `price` directives only. Never `include` a remote URL.
- The generator refuses a fixture that does not load cleanly, so a vacuous result cannot be recorded.
- The output holds no timestamps and no absolute paths (the fixture directory is stripped from `meta` cells), so it is byte-identical on every machine.

## Regenerate the oracle

Run from `backend-cluster/ledger`, with `beanquery` 0.2.0 and `beancount` 3 installed. The CLI environment has both:

```sh
(cd ../../cli && uv sync --all-groups)
../../cli/.venv/bin/python scripts/bql-oracle/generate-bql-oracle.py
```

Commit `bql-oracle.json` with the `queries.json` or fixture change that required it. The file records a hash of both inputs in `sourceHash`, and both replays recompute it in Node (CI runs no Python), so a query or fixture edited without regenerating fails `yarn test`, `yarn verify:rustledger` and `yarn compare:bql-oracle` with the command above. Any byte of `queries.json` or a fixture counts, including whitespace.

## Add a query

1. Append `{ "id", "ledger", "source", "query" }` to `queries.json`. The `id` is unique and kebab-case; `source` names the note or finding, for example `w23-routine/212`.
2. Regenerate the oracle and run `yarn compare:bql-oracle`.
3. If the engine and stock differ, the difference is the engine's: report it upstream, and name it in the ledger README if users will meet it. An answer the service must hold belongs in `scripts/verify-rustledger.ts`, which is a gate.

## What is compared

A query is compared on five axes:

| Kind | Meaning |
| --- | --- |
| `outcome` | One side refused the query and the other answered it. Two refusals always agree: stock's exception class and the engine's wording are not compared. |
| `columns` | Different column names or a different column count. |
| `dtype` | A column carries a different type name. |
| `row-count` | A different number of rows. |
| `cells` | A different value in a row both sides returned. |

Representation differences that carry no meaning are removed before comparing cells: an Amount is a pair in stock and a one-entry map in the engine, a Position is a pair of units and cost in stock and the lot as Beancount writes it (`5 QAPX {10 USD, 2026-08-30}`) in the engine, an Inventory is a list in stock and a map in the engine, a set is a list in stock and the double-space-joined string stock prints, and a number is a number or its decimal text.

## Limits

The oracle is stock beanquery **0.2.0**. A behavior newer stock versions add (for example `account_balance`) shows up here as a difference. Regenerating on a newer beanquery is a deliberate change: update `ENGINE_BEANQUERY` in the generator, regenerate, and review every changed answer.

## Report oracle (w23-routine/m41)

The trial balance, balance sheet and income statement are compared with stock beancount through the same corpus. `report-cases.json` names a report, a conversion mode and the `report-*` query in `queries.json` that defines the figure in stock BQL (`SELECT account, <fn>(sum(position)) … GROUP BY account`, with `units`, `cost`, `value` and `convert` for the modes `units`, `at_cost`, `at_value` and `usd`). `replay-report-oracle.ts` runs the report through `LedgerFinanceService`, flattens each account tree to the balance each account holds, and fails on a missing or extra account or a different amount (as exact decimals, so `96` and `96.00` agree). The fixtures `reports.bean` (no `price` directives: only `@` annotations) and `reports-priced.bean` (the same ledger with directives) cover the price paths.

- The `report-*` queries carry `"replay": false`, so the BQL replay skips them: their question is whether the report agrees with stock, not whether the engine's BQL does. One, `report-plain-trial-balance-at_value`, is replayed on purpose to document that the engine's `value()` prices a lot from an `@` annotation, which stock without `implicit_prices` does not (w1/229).
- Deviations are in `report-allowlist.json`: each entry names one case, the kinds of difference it excuses (the table above), a `references` path in this repository and a `note`. The replay refuses an entry for a case that does not exist, a second one for a case, a path that does not resolve, and a kind the report no longer shows, so the list cannot rot. The reports' `at_value` is Fava's `get_market_value`: a lot with no price directive is valued at cost, where stock BQL `value()` leaves the units. Under a currency conversion the reports value each income and expenses posting at its own date (w1/m49), where stock `convert(sum(position), 'USD')` values the account's sum at the latest price.
- The balance sheet adds equity accounts no ledger declares (`Equity:Earnings:Current`, `Equity:Earnings:Previous`, `Equity:Conversions:Current`, `Equity:Earnings:Unrealized` or its legacy `Equity:Unrealized` path); the replay ignores them by name.
- Regenerate with the same command as the BQL oracle: the answers live in `bql-oracle.json`.
