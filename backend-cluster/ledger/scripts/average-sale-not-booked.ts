/**
 * A sale from an AVERAGE position, on the live engine through the real
 * services (w31-routine/183). Beancount 3.2.3 reports "AVERAGE method is not
 * supported" and books no such sale. The engine books it at the average cost,
 * and the error w21/708 added was listed while every number counted the sale:
 * 4 QAVTI, 590 USD cash and a 14 USD gain where `bean-query` holds 5 QAVTI in
 * two lots, 470 USD cash and no gain from it. The sale is now marked not
 * booked, as w21/m5 marks the engine's own booking failures, and BQL runs
 * without it. The answers below are stock `bean-query`'s on the same text,
 * with a FIFO sale beside it that both book (its 20 USD gain).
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
  '2026-08-30 open Assets:Broker "AVERAGE"',
  '2026-08-30 open Assets:Fifo "FIFO"',
  "2026-08-30 open Assets:Cash USD",
  "2026-08-30 open Income:Gains USD",
  "2026-08-30 open Equity:Opening-Balances",
  "",
  '2026-08-30 * "fund"',
  "  Assets:Cash   1000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-30 * "buy1"',
  "  Assets:Broker  2 QAVTI {100 USD}",
  "  Assets:Cash   -200 USD",
  "",
  '2026-08-30 * "buy2"',
  "  Assets:Broker  3 QAVTI {110 USD}",
  "  Assets:Cash   -330 USD",
  "",
  '2026-08-31 * "sell1"',
  "  Assets:Broker  -1 QAVTI {}",
  "  Assets:Cash    120 USD",
  "  Income:Gains",
  "",
  '2026-08-30 * "fifo buy"',
  "  Assets:Fifo  2 QAFF {100 USD}",
  "  Equity:Opening-Balances",
  "",
  '2026-08-31 * "fifo sell"',
  "  Assets:Fifo  -1 QAFF {}",
  "  Equity:Opening-Balances  120 USD",
  "  Income:Gains",
  "",
].join("\n");

/** A `pad` sends BQL over the snapshot's materialized stream instead. */
const PADDED = LEDGER.replace(
  "2026-08-30 open Equity:Opening-Balances\n",
  [
    "2026-08-30 open Equity:Opening-Balances",
    "2026-08-30 open Assets:Pad USD",
    "2026-08-30 pad Assets:Pad Equity:Opening-Balances",
    "2026-08-31 balance Assets:Pad 5 USD",
    "",
  ].join("\n"),
);

/**
 * A sale larger than the position: stock stops at `AVERAGE method is not
 * supported`, and the engine's own `Not enough units` for it is not listed
 * beside it (w31-routine/202).
 */
const TOO_LARGE = LEDGER.replace(
  "  Assets:Broker  -1 QAVTI {}\n  Assets:Cash    120 USD",
  "  Assets:Broker  -6 QAVTI {}\n  Assets:Cash    720 USD",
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

async function surfaces(name: string, source: string) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: `synthetic/average-sale-${name}`,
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
  const journal = new LedgerJournalService(repo, {} as never);
  const sales = (await journal.getJournal(params)).data.filter((row) =>
    String(row.narration).includes("sell"),
  ) as unknown as Array<{
    narration: string;
    entry_hash: string;
    not_booked?: boolean;
  }>;
  const context = async (narration: string) => {
    const row = sales.find((sale) => sale.narration === narration)!;
    const found = await journal.getContext({
      ...params,
      entryHash: row.entry_hash,
    });
    return (found.entry as { not_booked?: boolean }).not_booked === true;
  };
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    journal: Object.fromEntries(
      sales.map((sale) => [sale.narration, sale.not_booked === true]),
    ),
    context: {
      sell1: await context("sell1"),
      fifo: await context("fifo sell"),
    },
    trial: {
      ...leaves(trial.assets_hierarchy_data),
      ...leaves(trial.income_hierarchy_data),
    },
    lots: await rows(
      "SELECT account, currency, cost_number, units(sum(position)) AS units, " +
        "cost(sum(position)) AS book_value WHERE account ~ 'Broker|Fifo' " +
        "GROUP BY account, currency, cost_number ORDER BY account, cost_number",
    ),
    balances: await rows(
      "SELECT account, sum(position) AS total WHERE account ~ 'Cash|Gains' " +
        "GROUP BY account ORDER BY account",
    ),
  };
}

/** An inventory cell, as the shell returns it. */
const units = (number: string, currency: string) => ({ [currency]: number });

export async function verifyAverageSaleNotBooked(): Promise<void> {
  // The raw engine refuses the larger sale itself. Once it stops, the rule
  // that drops its error beside the AVERAGE one has nothing to drop.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": TOO_LARGE }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [
      'Not enough units in Assets:Broker: requested 6, available 5; not enough to reduce (2026-08-31, "sell1")',
    ],
    "the raw engine no longer refuses an AVERAGE sale larger than the position; check its errors against stock's one (w31-routine/202)",
  );
  for (const [name, source, pad] of [
    ["plain", LEDGER, {}],
    ["padded", PADDED, { "Assets:Pad": { USD: "5" } }],
    ["too-large", TOO_LARGE, {}],
  ] as const) {
    deepStrictEqual(
      await surfaces(name, source),
      {
        errors: [
          [name === "padded" ? 22 : 19, "AVERAGE method is not supported"],
        ],
        journal: { "fifo sell": false, sell1: true },
        context: { sell1: true, fifo: false },
        trial: {
          "Assets:Broker": { QAVTI: "5" },
          "Assets:Cash": { USD: "470" },
          "Assets:Fifo": { QAFF: "1" },
          ...pad,
          "Income:Gains": { USD: "-20" },
        },
        lots: [
          [
            "Assets:Broker",
            "QAVTI",
            "100",
            units("2", "QAVTI"),
            units("200", "USD"),
          ],
          [
            "Assets:Broker",
            "QAVTI",
            "110",
            units("3", "QAVTI"),
            units("330", "USD"),
          ],
          [
            "Assets:Fifo",
            "QAFF",
            "100",
            units("1", "QAFF"),
            units("100", "USD"),
          ],
        ],
        balances: [
          ["Assets:Cash", units("470", "USD")],
          ["Income:Gains", units("-20", "USD")],
        ],
      },
      `a sale from an AVERAGE position is listed, not booked and in no balance, as in stock (${name}, w31-routine/183)`,
    );
  }
  console.log(
    "✓ a sale from an AVERAGE position is reported, marked not booked and counted nowhere, as stock (w31-routine/183), with stock's one error when it is also too large (w31-routine/202)",
  );
}
