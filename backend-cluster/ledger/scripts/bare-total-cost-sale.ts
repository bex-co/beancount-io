/**
 * A sale written with a bare total cost, on the live engine through the real
 * services (w31-routine/187). Beancount 3.2.3 reads `-5 QAVTI {{500 USD}}` as the
 * 5 units whose cost totals 500 USD and books it against the 100 USD lot.
 * rustledger 0.24.0 booked it against the sale's date, found no lot and
 * refused it `No matching lot`, so the sale was marked not booked and every
 * balance kept 10 QAVTI, 1800 USD cash and no gain; and a cover of a short
 * written that way panicked the engine. The parse hands the engine the
 * compound `{0 # 500 USD}` Beancount reads it as (`withCompoundTotalCosts`).
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text: the bare total books, a total no lot matches (`{{505 USD}}`) is still
 * refused, and a buy and a short written with a total book as before. The
 * refused sale keeps its total cost in the journal (101 USD a unit). The
 * other spellings of a total (a label, no space, an expression) book the same
 * way, and a cover written with a labelled total no longer panics the engine
 * and fails the load (w31-routine/188).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";

const LEDGER = [
  "2026-08-20 open Assets:Broker",
  "2026-08-20 open Assets:Short",
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Income:Gains USD",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  2000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy"',
  "  Assets:Broker  10 QAVTI {100 USD}",
  "  Assets:Cash  -1000 USD",
  "",
  '2026-08-21 * "buy total"',
  "  Assets:Broker  4 QAVTB {{1000 USD}}",
  "  Assets:Cash  -1000 USD",
  "",
  '2026-08-21 * "short"',
  "  Assets:Short  -4 QASH {{100 USD}}",
  "  Assets:Cash  100 USD",
  "",
  '2026-08-22 * "sell"',
  "  Assets:Broker  -5 QAVTI {{500 USD}}",
  "  Assets:Cash  550 USD",
  "  Income:Gains",
  "",
  '2026-08-22 * "cover"',
  "  Assets:Short  2 QASH {{50 USD}}",
  "  Assets:Cash  -60 USD",
  "  Income:Gains",
  "",
].join("\n");

/** The same ledger with a sale whose total matches no lot. */
const WRONG = LEDGER.replace("{{500 USD}}", "{{505 USD}}");

/** A sale and a cover with a total written with a label, no space or an expression. */
const SPELLINGS = [
  "2026-08-20 open Assets:Broker",
  "2026-08-20 open Assets:Short",
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Income:Gains USD",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  2000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy"',
  '  Assets:Broker  10 QAVTI {100 USD, "lotA"}',
  "  Assets:Broker  10 QAVTB {100 USD}",
  "  Assets:Cash  -2000 USD",
  "",
  '2026-08-21 * "short"',
  '  Assets:Short  -4 QASH {{100 USD, "s1"}}',
  "  Assets:Cash  100 USD",
  "",
  '2026-08-22 * "sell"',
  '  Assets:Broker  -5 QAVTI {{500 USD, "lotA"}}',
  "  Assets:Broker  -2 QAVTB {{200USD}}",
  "  Assets:Broker  -3 QAVTB {{(150*2) USD}}",
  "  Assets:Cash  1100 USD",
  "  Income:Gains",
  "",
  '2026-08-22 * "cover"',
  '  Assets:Short  2 QASH {{50 USD, "s1"}}',
  "  Assets:Cash  -60 USD",
  "  Income:Gains",
  "",
].join("\n");

/** The same ledger with a labelled total that matches no lot. */
const WRONG_SPELLING = SPELLINGS.replace(
  '{{500 USD, "lotA"}}',
  '{{505 USD, "lotA"}}',
);

type Tree = {
  account: string;
  balance: Record<string, string>;
  children: Tree[];
};

const leaves = (tree: Tree): Record<string, Record<string, string>> =>
  Object.assign(
    Object.keys(tree.balance).length > 0
      ? { [tree.account]: tree.balance }
      : {},
    ...tree.children.map(leaves),
  );

type JournalRow = {
  narration: string;
  not_booked?: boolean;
  postings: Array<{
    account: string;
    cost: { number: string; currency: string; date: string } | null;
  }>;
};

/**
 * What a ledger's errors, journal (the `sell` and `cover` entries), trial
 * balance and BQL lots and balances read through the real services. Shared
 * with `compound-cost-interpolation.ts` (w31-routine/189).
 */
export async function surfaces(name: string, source: string) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: `synthetic/bare-total-cost-${name}`,
    userId: undefined,
  };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const rows = async (query: string) =>
    (
      await new LedgerShellService(repo, {} as never).queryShell({
        ...params,
        query,
      })
    ).table?.rows;
  const journal = (
    await new LedgerJournalService(repo, {} as never).getJournal(params)
  ).data as unknown as JournalRow[];
  const sales = journal.filter((row) =>
    ["sell", "cover"].includes(row.narration),
  );
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    sales: Object.fromEntries(
      sales.map((sale) => [
        sale.narration,
        {
          notBooked: sale.not_booked === true,
          cost: sale.postings.flatMap(({ cost }) =>
            cost === null
              ? []
              : [`${cost.number} ${cost.currency} ${cost.date}`],
          ),
        },
      ]),
    ),
    trial: {
      ...leaves(trial.assets_hierarchy_data),
      ...leaves(trial.income_hierarchy_data),
    },
    lots: await rows(
      "SELECT account, currency, cost_number, units(sum(position)) AS units, " +
        "cost(sum(position)) AS book_value WHERE account ~ 'Broker|Short' " +
        "GROUP BY account, currency, cost_number " +
        "ORDER BY account, currency, cost_number",
    ),
    balances: await rows(
      "SELECT account, sum(position) AS total WHERE account ~ 'Cash|Gains' " +
        "GROUP BY account ORDER BY account",
    ),
  };
}

/** An inventory cell, as the shell returns it. */
export const units = (number: string, currency: string) => ({
  [currency]: number,
});

export async function verifyBareTotalCostSale(): Promise<void> {
  // The raw engine still books a bare total against the sale's date. Once it
  // books this sale (rustledger#2306) and refuses `{{505 USD}}` here too
  // (rustledger#2325), drop withCompoundTotalCosts and withTotalCostsRead.
  const mod = await loadRustledger();
  // Only the long sale: the engine panics on the cover.
  const sale = LEDGER.slice(0, LEDGER.indexOf('2026-08-22 * "cover"'));
  const raw = mod.Ledger.fromFiles({ "main.bean": sale }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    ['No matching lot for QAVTI in Assets:Broker (2026-08-22, "sell")'],
    "the raw engine books a bare total cost sale now; check it refuses {{505 USD}} as stock does, then drop the rewrite (w31-routine/187)",
  );

  const lots = (qavti: [string, string]) => [
    ["Assets:Broker", "QAVTB", "250", units("4", "QAVTB"), units("1000", "USD")],
    [
      "Assets:Broker",
      "QAVTI",
      "100",
      units(qavti[0], "QAVTI"),
      units(qavti[1], "USD"),
    ],
    ["Assets:Short", "QASH", "25", units("-2", "QASH"), units("-50", "USD")],
  ];
  deepStrictEqual(
    await surfaces("booked", LEDGER),
    {
      errors: [],
      sales: {
        sell: { notBooked: false, cost: ["100 USD 2026-08-21"] },
        cover: { notBooked: false, cost: ["25 USD 2026-08-21"] },
      },
      trial: {
        "Assets:Broker": { QAVTB: "4", QAVTI: "5" },
        "Assets:Cash": { USD: "590" },
        "Assets:Short": { QASH: "-2" },
        "Income:Gains": { USD: "-40" },
      },
      lots: lots(["5", "500"]),
      balances: [
        ["Assets:Cash", units("590", "USD")],
        ["Income:Gains", units("-40", "USD")],
      ],
    },
    "a sale and a cover written with a bare total cost book against the matching lot, as stock does (w31-routine/187)",
  );
  deepStrictEqual(
    await surfaces("refused", WRONG),
    {
      errors: [
        [23, 'No matching lot for QAVTI in Assets:Broker (2026-08-22, "sell")'],
      ],
      sales: {
        sell: { notBooked: true, cost: ["101 USD "] },
        cover: { notBooked: false, cost: ["25 USD 2026-08-21"] },
      },
      trial: {
        "Assets:Broker": { QAVTB: "4", QAVTI: "10" },
        "Assets:Cash": { USD: "40" },
        "Assets:Short": { QASH: "-2" },
        "Income:Gains": { USD: "10" },
      },
      lots: lots(["10", "1000"]),
      balances: [
        ["Assets:Cash", units("40", "USD")],
        ["Income:Gains", units("10", "USD")],
      ],
    },
    "a bare total cost that matches no lot is still refused and counted nowhere, as stock refuses it (w31-routine/187)",
  );

  const spelledLots = (qavti: string, qavtb: string) => [
    [
      "Assets:Broker",
      "QAVTB",
      "100",
      units(qavtb, "QAVTB"),
      units(`${Number(qavtb) * 100}`, "USD"),
    ],
    [
      "Assets:Broker",
      "QAVTI",
      "100",
      units(qavti, "QAVTI"),
      units(`${Number(qavti) * 100}`, "USD"),
    ],
    ["Assets:Short", "QASH", "25", units("-2", "QASH"), units("-50", "USD")],
  ];
  deepStrictEqual(
    await surfaces("spellings", SPELLINGS),
    {
      errors: [],
      sales: {
        sell: {
          notBooked: false,
          cost: [
            "100 USD 2026-08-21",
            "100 USD 2026-08-21",
            "100 USD 2026-08-21",
          ],
        },
        cover: { notBooked: false, cost: ["25 USD 2026-08-21"] },
      },
      trial: {
        "Assets:Broker": { QAVTB: "5", QAVTI: "5" },
        "Assets:Cash": { USD: "1140" },
        "Assets:Short": { QASH: "-2" },
        "Income:Gains": { USD: "-90" },
      },
      lots: spelledLots("5", "5"),
      balances: [
        ["Assets:Cash", units("1140", "USD")],
        ["Income:Gains", units("-90", "USD")],
      ],
    },
    "a sale and a cover written with a labelled, unspaced or computed total book against the matching lot, as stock does (w31-routine/188)",
  );
  deepStrictEqual(
    await surfaces("spellings-refused", WRONG_SPELLING),
    {
      errors: [
        [20, 'No matching lot for QAVTI in Assets:Broker (2026-08-22, "sell")'],
      ],
      sales: {
        sell: {
          notBooked: true,
          cost: ["101 USD ", "100 USD ", "100 USD "],
        },
        cover: { notBooked: false, cost: ["25 USD 2026-08-21"] },
      },
      trial: {
        "Assets:Broker": { QAVTB: "10", QAVTI: "10" },
        "Assets:Cash": { USD: "40" },
        "Assets:Short": { QASH: "-2" },
        "Income:Gains": { USD: "10" },
      },
      lots: spelledLots("10", "10"),
      balances: [
        ["Assets:Cash", units("40", "USD")],
        ["Income:Gains", units("10", "USD")],
      ],
    },
    "a labelled total that matches no lot is still refused and counted nowhere, as stock refuses it (w31-routine/188)",
  );
  console.log(
    "✓ a sale written with a total cost, in any spelling, books against its lot, and one matching no lot is refused, as stock (w31-routine/187, w31-routine/188)",
  );
}
