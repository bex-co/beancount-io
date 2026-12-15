# ADR030: Average-cost gains are derived from the ledger's lots, never booked

- Status: Proposed
- Status notes: Proposed since 2026-12-14 (written as Draft the same day from `/pm-brainstorm for w5`). The owner approved the design and answered its three questions: the default pool stays per account, the CLI ships first with the hosted surfaces after it, and the work is scheduled now on the upstream evidence. See [Owner decisions](#owner-decisions-2026-12-14).
- Date: 2026-12-14
- Decision owners: CLI (`cli/`, which defines the method in `bea report capital-gains`); backend-v2 (`backend-cluster/backend-v2`, whose REST, GraphQL, and MCP capital-gains report follows it); customer skills (`skills/`, which call it)
- Scope: How a ledger booked by lot reports realized gains at average cost: the pool, the arithmetic for each kind of posting, the output, and the surfaces that carry it. Also why booking itself stays per lot.

## Context

### The need

Some tax regimes compute the gain on a security from the weighted average cost of the whole holding, not from the lot that was sold. Examples are France's *prix de revient unitaire*, Canada's adjusted cost base, Sweden's *genomsnittsmetoden*, and the UK's Section 104 pool. A Beancount ledger records lots, so these users cannot get the figure their return asks for from the ledger:

- [beancount/beancount#940](https://github.com/beancount/beancount/issues/940), "Enable AVERAGE cost booking", has 27 👍. It was opened on 2025-02-09 after AVERAGE was rolled back upstream in 2021, and upstream has no active work on it. The last comment (2025-11-30) is from a user who moved from the US to Sweden: Sweden needs the average, while the US return still needs the specific lots.
- People have built their own ways around it: a [script for the Canadian adjusted cost base](https://groups.google.com/g/beancount/c/j61EfRUoLRc), an [average-cost plugin linked from a thread on reporting to the CRA](https://groups.google.com/g/beancount/c/SmXfibP6XRE/m/yCWn48i2CAAJ), and [`NONE` booking with averages computed by hand](https://groups.google.com/g/beancount/c/UcEqxDKtqB8).
- No Beancount.io user has asked for this yet. The evidence comes from upstream users who keep the same kind of ledger with the same booking rules.

### What exists

- Beancount 3 parses `AVERAGE` but refuses every sale from such a position with `AVERAGE method is not supported`. The ledger service refuses the same sales although its engine could book them at the average ([w21/708](../../.pm/w21/done/708.md), [`average-booking.ts`](../../backend-cluster/ledger/src/foundation/rustledger/average-booking.ts)). The CLI follows the same rule ([w5/162](../../.pm/w5/done/162.md), [w5/764](../../.pm/w5/done/764.md)). A ledger that passes here therefore passes upstream `bean-check` too.
- `bea report capital-gains` reports realized gains one row per lot closed, using the booked cost and price (`_capital_gains` in [`cli/src/bea_engine/report.py`](../../cli/src/bea_engine/report.py)). The hosted report on REST (`GET /api-gateway/v1/ledgers/{owner}/{name}/capital-gains`), GraphQL (`getLedgerCapitalGains`), and the MCP resource `beancount://{owner}/{name}/capital-gains` copies the CLI's method ([`gains.ts`](../../backend-cluster/backend-v2/src/features/ledger/utils/gains.ts)), and the `capital-gains-*-parity` tests hold the two to the same answers.
- The customer skills tell a user who needs average cost to keep those figures outside the ledger, or not to record the sale ([`beancount-trade`](../../skills/beancount-trade/SKILL.md), Booking methods; [`beancount-init`](../../skills/beancount-init/SKILL.md)).

The lots keep the full purchase history, and an average needs nothing more than that history. The reverse is not true: once lots are averaged on entry, they cannot be recovered. So a ledger booked by lot can answer the average-cost question without changing how it books.

## Decision

### D1. Booking stays per lot

The ledger service and the CLI keep refusing `AVERAGE` exactly as Beancount 3 does. No write path re-costs lots to an average, and the gains a ledger books stay the per-lot gains. Revisit this only if upstream Beancount ships AVERAGE booking.

### D2. `capital-gains` takes a basis

- **CLI:** `bea report capital-gains --basis average`. The default, `--basis lots`, keeps today's output unchanged.
- **REST and the MCP resource:** the query parameter `basis=average`.
- **GraphQL:** a `basis` argument on `getLedgerCapitalGains`.

The CLI ships first, in a `bea` release that needs no deploy; REST, GraphQL, and MCP follow as separate work, live after a backend-v2 deploy. Once both have shipped, all four give the same answer, and the parity tests grow to cover it ([ADR008](./ADR008-backend-v2-surface-parity.md)). `--account`, `--time`, `--from-date`, and `--to-date` keep their meaning: they choose which sales are reported, never which postings feed a pool. The dashboard and the mobile apps show no capital-gains report today, and this record adds none. The skills reach the figures through the command.

### D3. The pool

By default, a pool is one commodity in one cost currency held in one account. `--pool <pattern>` merges every account that matches the pattern into one pool. It can be repeated, and it takes the same account matcher as `--account`. On REST and MCP it is `pool`; on GraphQL it is `pools`. An account that matches two patterns is a usage error. Accounts are never merged unless the user asks, so a tax-sheltered account is never averaged with a taxable one by default.

### D4. The arithmetic

Each pool holds a number of units and a total cost in its cost currency, both exact decimals. The state is built from the ledger's first transaction, whatever window is reported, as the per-lot report does today.

1. **Augmentation.** A posting that adds units with a cost, in the pool's direction, adds its units and its units × booked unit cost. A fee is part of the basis only when the ledger booked it into the cost, as with `{{total}}` or a unit cost that includes it. A separate commission posting is never read.
2. **Sale.** This is a reduction with a price. Selling *q* of the pool's *U* units costs *q*/*U* of its total cost. When *q* = *U*, the basis is the whole total cost and the pool returns to zero, so no rounding residue survives. Proceeds are computed exactly as in `lots`: price × units, or the sale's share of an `@@` total. The gain is proceeds minus basis. There is one row per sale posting, not one per lot.
3. **Unpriced legs of one commodity that offset in the same transaction** (a split, a transfer, a re-costing):
   - Within one pool, units change by the legs' net units and total cost by their net booked cost. A split leaves the cost unchanged. A return of capital booked as a reduce-and-re-add lowers the cost by exactly what was booked.
   - Across pools, each pool that loses units gives them up at its own average. The receiving pools share the given cost in proportion to the units each receives. No gain arises.
4. **Unpriced reduction with no offset** (a gift, a write-off). The units leave at the pool's average, no row is produced, and the reduction is listed under `unpriced_reductions` as today.
5. **Short pools.** A pool that holds negative units is not averaged. Its covers are listed under `not_averaged` with their location and contribute to no total.

### D5. The output

The envelope is the same as for `lots`, with `"basis": "average"`. Each row carries:

- `pool`: the pattern, or the account;
- `account`: the account of the sale posting;
- `commodity`, `sold`, `quantity`, `proceeds`;
- `average_cost`: the per-unit cost before the sale;
- `basis` and `gain`;
- `lot_basis` and `lot_gain`: the same sale's per-lot figures, which are what the ledger booked.

Rows have no `acquired`, `held_days`, or `long_held`, because a pooled average has no holding period. `totals` sums `gain` per currency under `average`, and `lot_totals` sums `lot_gain` the same way, so the difference from the booked gains is visible. Nothing is summed across currencies. The human heading names the basis and says that the ledger's booked gains stay per lot.

### D6. What it does not do

It computes a weighted average and nothing specific to any jurisdiction. The command's help and the skills say so:

- no same-day or 30-day matching before the pool, as the UK applies;
- no superficial-loss or wash-sale adjustment;
- no conversion of the basis into another currency: a pool is in its cost currency, and a regime that wants the basis in another currency at each trade date needs the lots costed in it;
- no adjustment the ledger did not book, such as a return of capital or a reinvested distribution that was never recorded;
- no statement of which method a user's country requires.

### D7. The skills

`beancount-trade` and `beancount-init` stop telling users to keep average-cost figures outside the ledger. `AVERAGE` booking is still refused. The user books each sale against lots under the account's method and asks for `bea report capital-gains --basis average`, with the D6 limits stated.

## Alternatives Considered

### Book AVERAGE in the engine (rejected)

The engine can book it, but the ledgers would then fail upstream `bean-check`. That breaks the promise that a ledger is a portable Beancount file, reverses w21/708, and drops the lots that a user under two regimes (the #940 case) still needs.

### A script in the `beancount-trade` skill (rejected)

This is the cheapest option, but it would be a third copy of the gains logic next to `report.py` and `gains.ts`, outside their parity tests. It would also reach only agents working on local ledgers.

### Re-cost the lots to the average on every buy (rejected)

This is the "sell everything and buy it back" workaround from the mailing list. It writes transactions that never happened and loses the lots.

### Modes per jurisdiction such as `--rules uk` (rejected for now)

These would encode tax law, which the product does not give advice on (the skills' "Don't advise on tax treatment"). Revisit if a particular jurisdiction's adjustments prove to be what blocks users.

### Pool every account by default (rejected)

That would average tax-sheltered and taxable accounts together without the user asking.

## Consequences

### Positive

- An investor under an average-cost regime gets each sale's figure from their own ledger, on the CLI and on the hosted API, with the lots intact.
- Ledgers stay valid under upstream Beancount.
- A user who booked `NONE` with averages typed by hand can check them against `average_cost`.

### Negative

- The gains the ledger books (per lot) and the average gains reported differ. The report shows both, but an income statement shows only the booked figure.
- `--pool` is a choice the user has to get right: the wrong pool gives the wrong average.
- One verb gains parameters on three API surfaces, and the hosted half is live only after a backend-v2 deploy.

## Owner decisions (2026-12-14)

The owner answered the three open questions when moving this record to `Proposed`:

1. **Default pool:** per account, as D3 states. Pooling every account that holds the commodity stays rejected as a default; `--pool` covers it on request.
2. **Ship order:** the CLI ships first (a `bea` release, no deploy), and the hosted surfaces (REST, GraphQL, MCP) follow as separate work, live after a backend-v2 deploy (D2).
3. **Timing:** scheduled now, on the upstream evidence in [The need](#the-need), before a Beancount.io user asks. How much the capital-gains report and the `beancount-trade` skill are used today is still not known.

## References

- [beancount/beancount#940](https://github.com/beancount/beancount/issues/940), the upstream request.
- `cli/src/bea_engine/report.py`, `_capital_gains`: the per-lot method this record extends.
- `backend-cluster/backend-v2/src/features/ledger/utils/gains.ts` and `src/features/ai-agent/api/__tests__/capital-gains-*-parity.test.ts`: the hosted copy and its parity tests.
- `backend-cluster/backend-v2/src/server/api/op-class.ts`, `Query.getLedgerCapitalGains`: the verb on REST, GraphQL, and MCP.
- `backend-cluster/ledger/src/foundation/rustledger/average-booking.ts`: the AVERAGE refusal.
- [ADR008](./ADR008-backend-v2-surface-parity.md) for surface parity, and [ADR014](./ADR014-cli-beancount-parity.md) for Beancount parity in the CLI.
