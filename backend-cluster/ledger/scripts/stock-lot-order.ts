/**
 * A sale that takes whole lots, on the live engine, through the shell the
 * REST, GraphQL and MCP query tools share and the journal service that
 * `listLedgerEntries`, `getEntryContext` and the capital-gains resource read
 * (w31-routine/333). Stock books each lot such a sale takes whole at the lot's units,
 * and lists a STRICT sale that takes every lot in the order the account took
 * them; rustledger 0.24.0 books the last at what is left of the written units
 * and lists them by date. So after `2 QAR {110 USD, 2026-09-03}` was bought
 * and `1 QAR {100 USD, 2026-09-02}` moved in, `-3.0 QAR {}` read `-1 {100}`,
 * `-2.0 {110}` where `bean-query`, `bea` and Fava read `-2 {110}`, `-1 {100}`.
 * The snapshot lists them as stock books them (`booked-lots.ts`), and BQL
 * reads its stream.
 *
 * The expected rows are stock `bean-query` 3.2.3's (beanquery 0.2.0) on the
 * same text. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { withLedger } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";
import { singleFileRepoFactory } from "./single-file-repo";

const LEDGER = `option "operating_currency" "USD"
2026-09-01 open Assets:Qa:Cash USD
2026-09-01 open Assets:Qa:Broker "STRICT"
2026-09-01 open Assets:Qa:Other
2026-09-01 open Assets:Qa:Fifo "FIFO"
2026-09-01 open Equity:Qa
2026-09-01 open Income:Qa:Gains

2026-09-01 * "fund"
  Assets:Qa:Cash  10000 USD
  Equity:Qa

2026-09-02 * "buy"
  Assets:Qa:Other  1 QAR {100 USD, 2026-09-02}
  Assets:Qa:Cash  -100 USD

2026-09-03 * "buy"
  Assets:Qa:Broker  2 QAR {110 USD, 2026-09-03}
  Assets:Qa:Cash  -220 USD

2026-09-04 * "transfer"
  Assets:Qa:Other  -1 QAR {100 USD, 2026-09-02}
  Assets:Qa:Broker  1 QAR {100 USD, 2026-09-02}

2026-09-05 * "fifo buy"
  Assets:Qa:Fifo  1.500 QAF {100 USD}
  Assets:Qa:Cash  -150.000 USD

2026-09-06 * "fifo buy"
  Assets:Qa:Fifo  2 QAF {110 USD}
  Assets:Qa:Cash  -220 USD

2026-09-10 * "sell all"
  Assets:Qa:Broker  -3.0 QAR {} @ 120 USD
  Assets:Qa:Cash  360.0 USD
  Income:Qa:Gains

2026-09-11 * "fifo sell"
  Assets:Qa:Fifo  -3.50 QAF {} @ 120 USD
  Assets:Qa:Cash  420.00 USD
  Income:Qa:Gains
`;

type Posting = {
  account: string;
  units?: { number: string; currency: string } | null;
  cost?: { date?: string | null } | null;
};
const lots = (postings: readonly Posting[]) =>
  postings
    .filter(({ cost }) => cost != null)
    .map(
      ({ account, units, cost }) =>
        `${account} ${units?.number} ${units?.currency} ${cost?.date}`,
    );

const STRICT_SALE = [
  "Assets:Qa:Broker -2 QAR 2026-09-03",
  "Assets:Qa:Broker -1 QAR 2026-09-02",
];
const FIFO_SALE = [
  "Assets:Qa:Fifo -1.500 QAF 2026-09-05",
  "Assets:Qa:Fifo -2 QAF 2026-09-06",
];

export async function verifyStockLotOrder(): Promise<void> {
  // The engine still books a sale's last lot at what is left of the written
  // units; since 0.25 it lists a STRICT sale's lots in stock's order
  // (w6/m14). Once it books them as stock does, retire booked-lots.ts.
  const raw = await withLedger({ "main.bean": LEDGER }, "main.bean", (ledger) =>
    ledger.getDirectives(),
  );
  const rawSale = (narration: string) =>
    lots(
      (
        raw.find(
          (directive) =>
            directive.type === "transaction" &&
            directive.narration === narration,
        ) as Extract<DirectiveJson, { type: "transaction" }>
      ).postings,
    );
  deepStrictEqual(
    [...rawSale("sell all"), ...rawSale("fifo sell")],
    [
      "Assets:Qa:Broker -2 QAR 2026-09-03",
      "Assets:Qa:Broker -1.0 QAR 2026-09-02",
      "Assets:Qa:Fifo -1.500 QAF 2026-09-05",
      "Assets:Qa:Fifo -2.000 QAF 2026-09-06",
    ],
    "the engine still books a sale's last lot at the written units, so booked-lots.ts is load-bearing",
  );

  const shell = new LedgerShellService(
    singleFileRepoFactory(LEDGER) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/stock-lot-order", userId: undefined };
  const rows = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  deepStrictEqual(
    await rows(
      "SELECT narration, account, number, currency, cost_number, cost_date WHERE narration ~ 'sell'",
    ),
    [
      ["sell all", "Assets:Qa:Broker", "-2", "QAR", "110", "2026-09-03"],
      ["sell all", "Assets:Qa:Broker", "-1", "QAR", "100", "2026-09-02"],
      ["sell all", "Assets:Qa:Cash", "360.0", "USD", null, null],
      ["sell all", "Income:Qa:Gains", "-40.0", "USD", null, null],
      ["fifo sell", "Assets:Qa:Fifo", "-1.500", "QAF", "100", "2026-09-05"],
      ["fifo sell", "Assets:Qa:Fifo", "-2", "QAF", "110", "2026-09-06"],
      ["fifo sell", "Assets:Qa:Cash", "420.00", "USD", null, null],
      ["fifo sell", "Income:Qa:Gains", "-50.00", "USD", null, null],
    ],
    "BQL lists a sale's lots at their units and in stock's order, as bean-query does (w31-routine/333)",
  );
  deepStrictEqual(
    (await rows("JOURNAL 'Assets:Qa:Broker'"))?.map((row) => [row[3], row[5]]),
    [
      ["buy", "2 QAR {110 USD, 2026-09-03}"],
      ["transfer", "1 QAR {100 USD, 2026-09-02}"],
      ["sell all", "-2 QAR {110 USD, 2026-09-03}"],
      ["sell all", "-1 QAR {100 USD, 2026-09-02}"],
    ],
    "JOURNAL lists the sale's lots as bean-query does (w31-routine/333)",
  );
  const printed = (await rows("PRINT"))?.find(([cell]) =>
    String(cell).includes('"sell all"'),
  );
  deepStrictEqual(
    String(printed?.[0])
      .split("\n")
      .slice(1, 3)
      .map((line) => line.trim().replace(/\s+/gu, " ")),
    [
      "Assets:Qa:Broker -2 QAR {110 USD, 2026-09-03} @ 120 USD",
      "Assets:Qa:Broker -1 QAR {100 USD, 2026-09-02} @ 120 USD",
    ],
    "PRINT writes the sale's lots as stock does (w31-routine/333)",
  );

  // The journal `listLedgerEntries` and the capital-gains resource read, the
  // Entry Context, and an edit: the sale's ID now hashes stock's units, and
  // still finds its text.
  const { factory } = committingRepo({ "main.bean": LEDGER });
  const journal = new LedgerJournalService(factory as never, {} as never);
  const entries = (
    await journal.getJournal({
      ...params,
      query: { limit: 100, includeSource: true } as never,
    })
  ).data as unknown as Array<{
    narration?: string;
    entry_hash: string;
    postings?: Posting[];
    source?: { sha256sum: string } | null;
  }>;
  const sale = entries.find((row) => row.narration === "sell all")!;
  deepStrictEqual(
    [
      ...lots(sale.postings ?? []),
      ...lots(
        entries.find((row) => row.narration === "fifo sell")?.postings ?? [],
      ),
    ],
    [...STRICT_SALE, ...FIFO_SALE],
    "the journal lists the sale's lots as stock books them (w31-routine/333)",
  );
  if (!sale.source) {
    throw new Error(
      "the journal finds no source for a sale whose units it restated (w31-routine/333)",
    );
  }
  const context = await journal.getContext({
    ...params,
    entryHash: sale.entry_hash,
  });
  deepStrictEqual(
    lots((context.entry as { postings: Posting[] }).postings),
    STRICT_SALE,
    "the Entry Context lists the sale's lots as stock books them (w31-routine/333)",
  );
  deepStrictEqual(
    context.slice.split("\n")[1],
    "  Assets:Qa:Broker  -3.0 QAR {} @ 120 USD",
    "the Entry Context opens the sale as written (w31-routine/333)",
  );
  const edit = await journal.updateSourceSlice({
    ...params,
    userId: "usr_1",
    entryHash: sale.entry_hash,
    sha256sum: sale.source.sha256sum,
    newContent: context.slice.replace('"sell all"', '"sell all, edited"'),
    dryRun: true,
  });
  deepStrictEqual(
    edit.validation.newErrors,
    [],
    "an edit of the sale finds its text (w31-routine/333)",
  );

  // w31-routine/578: unpadded and extended cost or header dates on a uniform-
  // scale STRICT sale still trigger the materialized BQL stream and return
  // stock's lot order matching the snapshot.
  const dateVariants: Array<[string, string]> = [
    [
      "unpadded cost dates (2026-9-3 / 2026-9-2)",
      `2026-01-01 open Assets:Qa:Cash USD
2026-01-01 open Assets:Qa:Broker QAR "STRICT"
2026-01-01 open Income:Qa:Gains USD

2026-09-03 * "buy1"
  Assets:Qa:Broker  2 QAR {110 USD, 2026-9-3}
  Assets:Qa:Cash  -220 USD
2026-09-04 * "buy2"
  Assets:Qa:Broker  1 QAR {100 USD, 2026-9-2}
  Assets:Qa:Cash  -100 USD
2026-09-05 * "sell"
  Assets:Qa:Broker  -3 QAR {} @ 120 USD
  Assets:Qa:Cash  360 USD
  Income:Qa:Gains
`,
    ],
    [
      "extended cost dates (02026-09-03 / 2026-009-002)",
      `2026-01-01 open Assets:Qa:Cash USD
2026-01-01 open Assets:Qa:Broker QAR "STRICT"
2026-01-01 open Income:Qa:Gains USD

2026-09-03 * "buy1"
  Assets:Qa:Broker  2 QAR {110 USD, 02026-09-03}
  Assets:Qa:Cash  -220 USD
2026-09-04 * "buy2"
  Assets:Qa:Broker  1 QAR {100 USD, 2026-009-002}
  Assets:Qa:Cash  -100 USD
2026-09-05 * "sell"
  Assets:Qa:Broker  -3 QAR {} @ 120 USD
  Assets:Qa:Cash  360 USD
  Income:Qa:Gains
`,
    ],
    [
      "unpadded buy header after earlier 2026-09-02 transaction",
      `2026-01-01 open Assets:Qa:Cash USD
2026-01-01 open Assets:Qa:Broker QAR "STRICT"
2026-01-01 open Income:Qa:Gains USD

2026-09-03 * "buy1"
  Assets:Qa:Broker  2 QAR {110 USD, 2026-09-03}
  Assets:Qa:Cash  -220 USD
2026-09-02 * "unrelated"
  Assets:Qa:Cash  1 USD
  Income:Qa:Gains  -1 USD
2026-9-4 * "buy2"
  Assets:Qa:Broker  1 QAR {100 USD, 2026-09-02}
  Assets:Qa:Cash  -100 USD
2026-09-05 * "sell"
  Assets:Qa:Broker  -3 QAR {} @ 120 USD
  Assets:Qa:Cash  360 USD
  Income:Qa:Gains
`,
    ],
  ];
  for (const [index, [label, source]] of dateVariants.entries()) {
    const variantShell = new LedgerShellService(
      singleFileRepoFactory(source) as never,
      {} as never,
    );
    const variantRows = (
      await variantShell.queryShell({
        ledgerId: `synthetic/stock-lot-order-578-${index}`,
        userId: undefined,
        query:
          "SELECT position FROM narration = 'sell' WHERE account = 'Assets:Qa:Broker'",
      })
    ).table?.rows;
    deepStrictEqual(
      variantRows,
      [
        ["-2 QAR {110 USD, 2026-09-03}"],
        ["-1 QAR {100 USD, 2026-09-02}"],
      ],
      `BQL returns stock STRICT lot order for ${label} (w31-routine/578)`,
    );
  }
  console.log(
    "✓ a sale that takes whole lots lists them at their units and in stock's order in BQL, JOURNAL, PRINT, the journal and Entry Context, and its edit finds the text (w31-routine/333, w31-routine/578)",
  );
}
