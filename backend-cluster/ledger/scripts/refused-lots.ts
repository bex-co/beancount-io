/**
 * A sale after a refused transaction that moved a lot, on the live engine
 * through the real services (w31-routine/200). The ledger refuses a swap out of an
 * AVERAGE position (w31-routine/183) and a buy whose cost currency stock cannot
 * categorize (w31-routine/198), but the engine had booked both, so a later sale booked
 * against their lots: a LIFO sale took the swap's 20 USD lot (a 20 USD gain
 * where stock books 40 USD), a sale of 9 was booked where stock holds 8 and
 * refuses it, a STRICT sale stock books was refused as ambiguous, and a FIFO
 * sale took the refused buy's 20 lot instead of the 10 USD one. The ledger is
 * now booked again without the refused transactions. The answers below are
 * stock `bean-check` and `bean-query` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { fileMapRepoFactory } from "./single-file-repo";

const AVERAGE_SWAPS = [
  '2026-01-01 open Assets:Avg "AVERAGE"',
  '2026-01-01 open Assets:Lifo "LIFO"',
  '2026-01-01 open Assets:Strict "STRICT"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Income:Gains USD",
  "2026-01-01 open Equity:Opening-Balances",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  1000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-01-02 * "buy avg"',
  "  Assets:Avg  10 QAA {10 USD}",
  "  Assets:Cash  -100 USD",
  "",
  '2026-01-02 * "buy lifo"',
  "  Assets:Lifo  10 QAL {10 USD}",
  "  Assets:Cash  -100 USD",
  "",
  '2026-01-02 * "buy strict"',
  "  Assets:Strict  10 QAT {10 USD}",
  "  Assets:Cash  -100 USD",
  "",
  '2026-01-03 * "swap lifo"',
  "  Assets:Avg  -5 QAA {}",
  "  Assets:Lifo  2.5 QAL {20 USD}",
  "",
  '2026-01-03 * "swap strict"',
  "  Assets:Avg  -1 QAA {}",
  "  Assets:Strict  0.5 QAT {20 USD}",
  "",
  '2026-01-04 * "sell lifo"',
  "  Assets:Lifo  -2 QAL {} @ 30 USD",
  "  Assets:Cash  60 USD",
  "  Income:Gains",
  "",
  '2026-01-04 * "sell strict"',
  "  Assets:Strict  -2 QAT {} @ 30 USD",
  "  Assets:Cash  60 USD",
  "  Income:Gains",
  "",
  '2026-01-05 * "sell lifo all"',
  "  Assets:Lifo  -9 QAL {} @ 30 USD",
  "  Assets:Cash  270 USD",
  "  Income:Gains",
  "",
].join("\n");

/** A `pad` sends BQL over the snapshot's materialized stream instead. */
const PADDED = AVERAGE_SWAPS.replace(
  "2026-01-01 open Equity:Opening-Balances\n",
  [
    "2026-01-01 open Equity:Opening-Balances",
    "2026-01-01 open Assets:Pad USD",
    "2026-01-01 pad Assets:Pad Equity:Opening-Balances",
    "2026-01-02 balance Assets:Pad 5 USD",
    "",
  ].join("\n"),
);

const UNCATEGORIZED_BUY = [
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Income:Gains USD",
  "2026-01-01 open Equity:Opening-Balances",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  1000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-01-02 * "buy two"',
  "  Assets:Broker  5 QAS {20}",
  "  Assets:Broker  5 QAS {22}",
  "  Assets:Cash  -210 USD",
  "",
  '2026-01-03 * "buy usd"',
  "  Assets:Broker  10 QAS {10 USD}",
  "  Assets:Cash  -100 USD",
  "",
  '2026-01-04 * "sell"',
  "  Assets:Broker  -5 QAS {} @ 30 USD",
  "  Assets:Cash  150 USD",
  "  Income:Gains",
  "",
].join("\n");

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

type Row = { narration: string; entry_hash: string; not_booked?: boolean };
type ContextPosting = {
  account: string;
  units: { number: string } | null;
  cost: { number: string } | null;
};

async function surfaces(name: string, source: string, sales: string[]) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: `synthetic/refused-lots-${name}`, userId: undefined };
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
  const entries = (await journal.getJournal(params)).data as unknown as Row[];
  /** Each sale's Entry Context: the lots it took, its gain, and whether booked. */
  const context = async (narration: string) => {
    const row = entries.find((entry) => entry.narration === narration)!;
    const found = await journal.getContext({
      ...params,
      entryHash: row.entry_hash,
    });
    const entry = found.entry as {
      not_booked?: boolean;
      postings: ContextPosting[];
    };
    // A sale that is not booked lists what the engine could read of it.
    if (entry.not_booked === true) return { booked: false };
    return {
      lots: entry.postings
        .filter((posting) => posting.cost !== null)
        .map((posting) => posting.cost!.number),
      gain:
        entry.postings.find((posting) => posting.account === "Income:Gains")
          ?.units?.number ?? null,
      booked: true,
    };
  };
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  return {
    errors: snapshot.errors
      .map((error) => [error.line ?? 0, error.message] as const)
      .sort(([left], [right]) => left - right),
    notBooked: entries
      .filter((entry) => entry.not_booked === true)
      .map((entry) => entry.narration)
      .sort(),
    context: Object.fromEntries(
      await Promise.all(
        sales.map(async (sale) => [sale, await context(sale)] as const),
      ),
    ),
    trial: {
      ...leaves(trial.assets_hierarchy_data),
      ...leaves(trial.income_hierarchy_data),
    },
    lots: await rows(
      "SELECT account, currency, cost_number, units(sum(position)) AS units, " +
        "cost(sum(position)) AS book_value " +
        "WHERE account ~ 'Lifo|Strict|Broker' " +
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

export async function verifyRefusedLots(): Promise<void> {
  for (const [name, source, shift, pad] of [
    ["plain", AVERAGE_SWAPS, 0, {}],
    ["padded", PADDED, 3, { "Assets:Pad": { USD: "5" } }],
  ] as const) {
    deepStrictEqual(
      await surfaces(name, source, [
        "sell lifo",
        "sell strict",
        "sell lifo all",
      ]),
      {
        errors: [
          [24 + shift, "AVERAGE method is not supported"],
          [28 + shift, "AVERAGE method is not supported"],
          [
            42 + shift,
            'Not enough units in Assets:Lifo: requested 9, available 8; not enough to reduce (2026-01-05, "sell lifo all")',
          ],
        ],
        notBooked: ["sell lifo all", "swap lifo", "swap strict"],
        context: {
          "sell lifo": { lots: ["10"], gain: "-40", booked: true },
          "sell strict": { lots: ["10"], gain: "-40", booked: true },
          "sell lifo all": { booked: false },
        },
        trial: {
          "Assets:Avg": { QAA: "10" },
          "Assets:Cash": { USD: "820" },
          "Assets:Lifo": { QAL: "8" },
          ...pad,
          "Assets:Strict": { QAT: "8" },
          "Income:Gains": { USD: "-80" },
        },
        lots: [
          ["Assets:Lifo", "QAL", "10", units("8", "QAL"), units("80", "USD")],
          [
            "Assets:Strict",
            "QAT",
            "10",
            units("8", "QAT"),
            units("80", "USD"),
          ],
        ],
        balances: [
          ["Assets:Cash", units("820", "USD")],
          ["Income:Gains", units("-80", "USD")],
        ],
      },
      `a sale after a refused AVERAGE swap books the lot stock books (${name}, w31-routine/200)`,
    );
  }
  deepStrictEqual(
    await surfaces("uncategorized", UNCATEGORIZED_BUY, ["sell"]),
    {
      errors: [
        [11, "Failed to categorize posting 1"],
        [12, "Failed to categorize posting 2"],
      ],
      notBooked: ["buy two"],
      context: { sell: { lots: ["10"], gain: "-100", booked: true } },
      trial: {
        "Assets:Broker": { QAS: "5" },
        "Assets:Cash": { USD: "1050" },
        "Income:Gains": { USD: "-100" },
      },
      lots: [
        ["Assets:Broker", "QAS", "10", units("5", "QAS"), units("50", "USD")],
      ],
      balances: [
        ["Assets:Cash", units("1050", "USD")],
        ["Income:Gains", units("-100", "USD")],
      ],
    },
    "a sale after a buy refused for its cost currency books the lot stock books (w31-routine/200)",
  );
  console.log(
    "✓ a sale after a refused transaction books, or is refused, as stock: not against the refused lots (w31-routine/200)",
  );
}
