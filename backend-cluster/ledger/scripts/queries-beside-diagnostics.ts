/**
 * BQL beside a ledger's recoverable errors, on the live engine through the
 * shell service REST `query`, GraphQL `queryShell` and MCP
 * `runBqlQueryStructured` share (w6/m14 t001). Stock `bean-query` 3.2.3
 * answers over the entries it loaded whatever `bean-check` reports: a failed
 * balance, a line it could not parse (it skips that transaction) or a
 * transaction it could not book (it books none of its postings, and keeps
 * the entry: `PRINT FROM` prints its header and `#entries` counts it). Since 0.25 the
 * engine answers no query, no columns and no rows, over a source it could not
 * parse in full or a transaction it could not book; the service then answers
 * over its snapshot, written out (`answerQuery` in `engine.ts`).
 *
 * Each ledger below holds a lot with a date and a label beside a plain lot, so
 * the cell carries every part of a cost through the worker. Stock's answers
 * are pinned below; an invalid query keeps its error.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, rejects } from "node:assert";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";

const BASE = [
  "2026-01-01 open Assets:Bank",
  '2026-01-01 open Assets:Broker VTI "STRICT"',
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Bank  1000 USD",
  "  Equity:Opening",
  "",
  '2026-01-03 * "buy lot a"',
  '  Assets:Broker  2 VTI {50 USD, 2026-01-03, "lot-a"}',
  "  Assets:Bank  -100 USD",
  "",
  '2026-01-04 * "buy lot b"',
  "  Assets:Broker  1 VTI {60 USD}",
  "  Assets:Bank  -60 USD",
  "",
];

const AFTER = ['2026-01-06 * "after"', "  Assets:Bank  5 USD", "  Equity:Opening"];

/** Each ledger, with what `bean-check` reports on it. */
const LEDGERS = {
  // Balance failed for 'Assets:Bank': expected 999 USD != accumulated 840 USD
  "failed balance": [...BASE, "2026-02-01 balance Assets:Bank  999 USD"],
  // syntax error, unexpected CURRENCY (the broken transaction is skipped)
  "unparsed line": [
    ...BASE,
    '2026-01-05 * "broken"',
    "  Assets:Bank  10 USD USD",
    "  Equity:Opening",
    "",
    ...AFTER,
  ],
  // No position matches … against balance (the sale is left out)
  "unbooked sale": [
    ...BASE,
    '2026-01-05 * "sell a lot never bought"',
    "  Assets:Broker  -1 VTI {70 USD}",
    "  Assets:Bank  70 USD",
    "",
    ...AFTER,
  ],
};

/** The lots as `bean-query` gives them for {@link LOT_QUERY}: every part of each cost. */
const LOTS = [
  ['2 VTI {50 USD, 2026-01-03, "lot-a"}'],
  ["1 VTI {60 USD, 2026-01-04}"],
];

const QUERY =
  "SELECT account, sum(position) AS p GROUP BY account ORDER BY account";
const LOT_QUERY =
  "SELECT str(position) WHERE account = 'Assets:Broker' ORDER BY date";
const ENTRY_QUERY = "SELECT count(*) FROM #entries WHERE type = 'transaction'";
const PRINT_QUERY = "PRINT FROM narration ~ 'sell'";
const LOCATION_QUERY = "SELECT lineno, filename WHERE narration = 'buy lot b'";
/** `bean-query`'s rows for {@link LOCATION_QUERY}: each posting's own line. */
const LOCATIONS = [
  [14, "main.bean"],
  [15, "main.bean"],
];

/**
 * `bean-query`'s rows for {@link QUERY} on each ledger, then its lots, the
 * transactions {@link ENTRY_QUERY} counts and what {@link PRINT_QUERY} prints.
 */
const STOCK: Record<keyof typeof LEDGERS, unknown[][][]> = {
  "failed balance": [
    [
      ["Assets:Bank", { USD: "840" }],
      ["Assets:Broker", { VTI: "3" }],
      ["Equity:Opening", { USD: "-1000" }],
    ],
    LOTS,
    [[3]],
    [],
  ],
  "unparsed line": [
    [
      ["Assets:Bank", { USD: "845" }],
      ["Assets:Broker", { VTI: "3" }],
      ["Equity:Opening", { USD: "-1005" }],
    ],
    LOTS,
    [[4]],
    [],
  ],
  "unbooked sale": [
    [
      ["Assets:Bank", { USD: "845" }],
      ["Assets:Broker", { VTI: "3" }],
      ["Equity:Opening", { USD: "-1005" }],
    ],
    LOTS,
    [[5]],
    [['\n2026-01-05 * "sell a lot never bought"\n']],
  ],
};

export async function verifyQueriesBesideDiagnostics(): Promise<void> {
  const mod = await loadRustledger();
  const refused: string[] = [];
  for (const [name, lines] of Object.entries(LEDGERS)) {
    const ledger = mod.Ledger.fromFiles(
      { "main.bean": lines.join("\n") },
      "main.bean",
    );
    if (ledger.query(QUERY).columns.length === 0) refused.push(name);
    ledger.free();
  }
  // Tripwire: when the engine answers these itself, the snapshot re-run in
  // `answerQuery` is no longer needed.
  deepStrictEqual(
    refused,
    ["unparsed line", "unbooked sale"],
    "the raw engine answers no query over an unparsed line or an unbooked sale, and does over a failed balance",
  );

  for (const [name, lines] of Object.entries(LEDGERS) as [
    keyof typeof LEDGERS,
    string[],
  ][]) {
    const shell = new LedgerShellService(
      fileMapRepoFactory({ "main.bean": lines.join("\n") }) as never,
      {} as never,
    );
    const params = {
      ledgerId: `synthetic/queries-beside-${name.replace(" ", "-")}`,
      userId: undefined,
    };
    const rows = async (query: string) =>
      (await shell.queryShell({ ...params, query })).table?.rows;
    deepStrictEqual(
      [
        await rows(QUERY),
        await rows(LOT_QUERY),
        await rows(ENTRY_QUERY),
        await rows(PRINT_QUERY),
      ],
      STOCK[name],
      `BQL beside a ${name} answers over the entries stock loads, every part of each lot's cost kept, an unbooked sale's entry kept without its postings (w6/m14)`,
    );
    deepStrictEqual(
      await rows(LOCATION_QUERY),
      LOCATIONS,
      `BQL beside a ${name} reads each posting's file and line, as stock does (w6/m14)`,
    );
    // Its own error alone: 0.25 lists the ledger's errors before it.
    await rejects(
      shell.queryShell({ ...params, query: "SELECT FROM WHERE" }),
      (error: Error) =>
        /syntax error/u.test(error.message) &&
        !/Balance failed|No position matches|unexpected CURRENCY|;/u.test(
          error.message,
        ),
      `an invalid query beside a ${name} keeps its error, and only its own (w6/m14)`,
    );
  }
  // A pad: BQL reads the copy the snapshot writes out, where a line would
  // be the copy's, so a query that reads one is refused.
  const padded = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": [
        ...BASE,
        "2026-01-01 open Assets:Pad",
        "2026-01-05 pad Assets:Pad Equity:Opening",
        "2026-01-06 balance Assets:Pad  5 USD",
      ].join("\n"),
    }) as never,
    {} as never,
  );
  const padParams = { ledgerId: "synthetic/queries-beside-pad", userId: undefined };
  await rejects(
    padded.queryShell({ ...padParams, query: LOCATION_QUERY }),
    /`filename` and `lineno` are not available in BQL on this ledger/u,
    "filename and lineno over the rewritten copy are refused, not the copy's (w6/m14)",
  );
  const rowCount = async (query: string) =>
    (await padded.queryShell({ ...padParams, query })).table?.rows.length;
  deepStrictEqual(
    await rowCount("SELECT date WHERE meta IS NOT NULL AND entry IS NOT NULL"),
    await rowCount("SELECT date"),
    "whether an entry has a meta is answered over the rewritten copy (w6/m14)",
  );
  deepStrictEqual(
    (
      await padded.queryShell({
        ...padParams,
        query: "SELECT meta WHERE narration = 'buy lot b'",
      })
    ).table?.rows,
    [[""], [""]],
    "a meta cell over the rewritten copy names neither the copy nor a line of it (w6/m14)",
  );
  // A cost without its number takes the copy only for cost() and weight: a
  // query that reads a line is answered from the ledger as written.
  const unnumbered = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": [
        "2026-01-01 open Assets:Broker",
        "2026-01-01 open Assets:Cash",
        '2026-01-02 * "buy"',
        "  Assets:Broker  2 HOOL {# 5 USD}",
        "  Assets:Cash  -5 USD",
      ].join("\n"),
    }) as never,
    {} as never,
  );
  const costRows = async (query: string) =>
    (
      await unnumbered.queryShell({
        ledgerId: "synthetic/cost-number-left-out",
        userId: undefined,
        query: `${query} WHERE account = 'Assets:Broker'`,
      })
    ).table?.rows;
  deepStrictEqual(
    [
      await costRows("SELECT filename, lineno, narration"),
      await costRows("SELECT lineno, cost(position)"),
      await costRows("SELECT cost(position), weight"),
    ],
    [
      [["main.bean", 4, "buy"]],
      [[4, { USD: "5" }]],
      [[{ USD: "5.0" }, { USD: "5.0" }]],
    ],
    "beside a cost that leaves its number out, filename and lineno answer, and cost() alone reads the number booked (w6/m14)",
  );
  // A meta key named `location` is the user's own: the copy writes none.
  const located = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": [
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Assets:Pad",
        "2026-01-01 open Equity:Opening",
        "2026-01-05 pad Assets:Pad Equity:Opening",
        "2026-01-06 balance Assets:Pad  5 USD",
        '2026-01-07 * "Hotel"',
        '  location: "Paris"',
        "  Assets:Cash  -5 USD",
        '    location: "Lyon"',
        "  Assets:Pad  5 USD",
        "",
      ].join("\n"),
    }) as never,
    {} as never,
  );
  deepStrictEqual(
    (
      await located.queryShell({
        ledgerId: "synthetic/queries-beside-located",
        userId: undefined,
        query:
          "SELECT entry_meta('location'), meta('location'), any_meta('location') WHERE entry_meta('location') = 'Paris'",
      })
    ).table?.rows,
    [
      ["Paris", "Lyon", "Lyon"],
      ["Paris", null, "Paris"],
    ],
    "a meta key named location over the rewritten copy answers, as stock (w6/m14)",
  );
  // An unbooked sale beside a pad: the copy keeps its entry without its
  // postings, as stock does and as the source path does above (w6/m14).
  const paddedSale = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": [
        ...LEDGERS["unbooked sale"].slice(0, -AFTER.length),
        "2026-01-01 open Assets:Pad",
        "2026-01-05 pad Assets:Pad Equity:Opening",
        "2026-01-06 balance Assets:Pad  5 USD",
      ].join("\n"),
    }) as never,
    {} as never,
  );
  const paddedSaleRows = async (query: string) =>
    (
      await paddedSale.queryShell({
        ledgerId: "synthetic/queries-beside-padded-sale",
        userId: undefined,
        query,
      })
    ).table?.rows;
  deepStrictEqual(
    [
      await paddedSaleRows(QUERY),
      await paddedSaleRows(ENTRY_QUERY),
      await paddedSaleRows(PRINT_QUERY),
    ],
    [
      [
        ["Assets:Bank", { USD: "840" }],
        ["Assets:Broker", { VTI: "3" }],
        ["Assets:Pad", { USD: "5" }],
        ["Equity:Opening", { USD: "-1005" }],
      ],
      [[5]],
      STOCK["unbooked sale"][3],
    ],
    "BQL beside an unbooked sale and a pad keeps the sale's entry without its postings, as bean-query does (w6/m14)",
  );
  // A sale at cost from an account whose shares a pad added: stock books
  // before it pads, so the sale opens a lot. The copy holds the padding, and
  // the sale, its cash leg with it, was gone from BQL (w6/m14).
  const soldFromPadding = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": [
        "2026-01-01 open Assets:Broker",
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Equity:Opening",
        "2026-01-02 pad Assets:Broker Equity:Opening",
        "2026-01-10 balance Assets:Broker  5 VTI",
        '2026-02-01 * "sell"',
        "  Assets:Broker  -3 VTI {10 USD} @ 12 USD",
        "  Assets:Cash  36 USD",
        "  Equity:Opening  -6 USD",
        "",
      ].join("\n"),
    }) as never,
    {} as never,
  );
  deepStrictEqual(
    (
      await soldFromPadding.queryShell({
        ledgerId: "synthetic/queries-beside-sold-padding",
        userId: undefined,
        query: "SELECT account, str(position) WHERE narration = 'sell'",
      })
    ).table?.rows,
    [
      ["Assets:Broker", "-3 VTI {10 USD, 2026-02-01}"],
      ["Assets:Cash", "36 USD"],
      ["Equity:Opening", "-6 USD"],
    ],
    "a sale at cost from padded shares is in BQL, as in bean-query (w6/m14)",
  );
  // The copy opens an account padded beside its lots "NONE"; what BQL lists is
  // the method written. A user's own `P` entry is no padding.
  const booked = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": [
        '2026-01-01 open Assets:Broker VTI "FIFO"',
        "2026-01-01 open Assets:Fund",
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Equity:Opening",
        "2026-01-02 pad Assets:Broker Equity:Opening",
        "2026-01-02 pad Assets:Fund Equity:Opening",
        "2026-01-10 balance Assets:Broker  5 VTI",
        "2026-01-10 balance Assets:Fund  5 VTI",
        '2026-02-01 * "sell"',
        "  Assets:Broker  -3 VTI {10 USD}",
        "  Assets:Fund  -1 VTI {10 USD}",
        "  Assets:Cash  40 USD",
        "",
      ].join("\n"),
    }) as never,
    {} as never,
  );
  const bookedRows = async (query: string) =>
    (
      await booked.queryShell({
        ledgerId: "synthetic/queries-beside-written-booking",
        userId: undefined,
        query,
      })
    ).table?.rows;
  deepStrictEqual(
    [
      await bookedRows("SELECT account, booking FROM #accounts"),
      await bookedRows("SELECT account FROM #accounts WHERE booking = 'FIFO'"),
      (await bookedRows("PRINT FROM type = 'open'"))?.slice(0, 2),
      await bookedRows("SELECT account WHERE narration = 'sell'"),
    ],
    [
      [
        ["Assets:Broker", "FIFO"],
        ["Assets:Cash", null],
        ["Assets:Fund", null],
        ["Equity:Opening", null],
      ],
      [["Assets:Broker"]],
      [
        ['2026-01-01 open Assets:Broker VTI "FIFO"\n'],
        ["2026-01-01 open Assets:Fund\n"],
      ],
      [["Assets:Broker"], ["Assets:Fund"], ["Assets:Cash"]],
    ],
    "BQL lists an account padded beside its lots with the booking method the ledger wrote (w6/m14)",
  );
  console.log(
    "✓ BQL beside a failed balance, an unparsed line or an unbooked sale answers as bean-query does, each posting's file and line included, and an invalid query keeps its error; over a pad's rewritten copy filename and lineno are refused (w6/m14)",
  );
}
