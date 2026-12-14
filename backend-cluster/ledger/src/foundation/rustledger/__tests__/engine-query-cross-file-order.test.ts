import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/177, w31-routine/178, w31-routine/318): BQL runs over the materialized
 * stream, not the files as written, when a day's entries of one kind sit in
 * two files out of stock's line order. Stock sorts a day by line number alone
 * across files; the engine lists it in load order, so BQL's rows, running
 * `balance`, `getprice` and the lots it booked disagreed with `bean-query`.
 * The live checks are `verifyCrossFileDayOrder`, `verifyHoldingsPriceOrder`
 * and `verifyCrossFileLotOrder` in `scripts/`; here the loader is stubbed and
 * the entry point each query ran against is recorded, as in
 * `engine-query-pad.test.ts`.
 */
const queriedEntryPoints: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (_files: unknown, entryPoint: string) => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => [] as DirectiveJson[],
        expandPads: () => ({
          directives: [] as DirectiveJson[],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => 0,
        query: () => {
          queriedEntryPoints.push(entryPoint);
          return { columns: ["value"], rows: [["1"]], errors: [] };
        },
        free: () => undefined,
      }),
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

const MATERIALIZED = "__plugin_transformed__.bean";
const AS_WRITTEN = "main.bean";

async function queriedFor(files: Record<string, string>): Promise<string[]> {
  await queryLedgerFilesResultInProcess(files, "main.bean", "SELECT 1");
  return queriedEntryPoints;
}

/** `main.bean` including `other.bean`, with `entry` on line 10. */
const main = (entry: string) =>
  `include "other.bean"\n${";\n".repeat(8)}${entry}\n`;
const GROCERIES =
  '2026-08-20 * "WHOLE FOODS" "Groceries"\n  Assets:Bank:Checking  -62.10 USD\n  Expenses:Food';
const REFUND =
  '2026-08-20 * "ACME" "Refund"\n  Assets:Bank:Checking  25.00 USD\n  Income:Salary\n';
const QUOTE = "2026-06-01 price QAPX 150 USD";
const buy = (cost: number) =>
  `2026-03-02 * "buy at ${cost}"\n  Assets:Broker  5 QAVTI {${cost} USD}\n  Equity:Funding`;

describe("queryLedgerFilesResultInProcess and one day's entries in two files", () => {
  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
  });

  it.each([
    // w31-routine/318: the refund on line 1 reads first in stock, last as loaded.
    ["transactions", GROCERIES, REFUND],
    ["notes", '2026-08-20 note Assets:X "a"', '2026-08-20 note Assets:X "b"'],
    // w31-routine/177: stock keeps the later line's quote, the engine the later load's.
    ["one commodity's quotes", QUOTE, "2026-06-01 price QAPX 300 USD\n"],
    // w31-routine/178: and books a day's lots in load order.
    ["lots", buy(100), `${buy(200)}\n`],
    ["lots in two accounts", buy(100), buy(200).replace("Broker", "Ira")],
    // w31-routine/564: date-glued, indented, and syntax-recovered same-day entries.
    [
      "date-glued transactions",
      GROCERIES.replace("2026-08-20 *", "2026-08-20*"),
      REFUND.replace("2026-08-20 *", "2026-08-20*"),
    ],
    [
      "date-glued prices",
      QUOTE.replace("2026-06-01 price", "2026-06-01price"),
      "2026-06-01price QAPX 300 USD\n",
    ],
    ["indented transaction", GROCERIES, `  ${REFUND}`],
    ["syntax-recovered transaction", GROCERIES, `// ${REFUND}`],
  ])(
    "queries the materialized stream for %s out of line order",
    async (_name, mine, other) => {
      expect(
        await queriedFor({ "main.bean": main(mine), "other.bean": other }),
      ).toEqual([MATERIALIZED]);
    },
  );

  // The lexer reads `2026/06/01` and `2026-6-1` as the same day (w31-routine/107).
  it.each(["2026/06/01", "2026-6-1", "﻿2026-06-01"])(
    "sees the included quote dated %j as the same day",
    async (date) => {
      expect(
        await queriedFor({
          "main.bean": main(QUOTE),
          "other.bean": `${date} price QAPX 300 USD\n`,
        }),
      ).toEqual([MATERIALIZED]);
    },
  );

  it.each([
    ["an included entry on a later line", `${";\n".repeat(20)}${REFUND}`],
    ["an entry on another day", REFUND.replace("2026-08-20", "2026-08-21")],
    ["another kind of entry", '2026-08-20 note Assets:X "seen"\n'],
  ])("queries the files as written for %s", async (_name, other) => {
    expect(
      await queriedFor({ "main.bean": main(GROCERIES), "other.bean": other }),
    ).toEqual([AS_WRITTEN]);
  });

  it.each([
    ["a quote on another day", "2026-06-02 price QAPX 300 USD\n"],
    ["another commodity's quote", "2026-06-01 price QAPY 300 USD\n"],
    ["no quote", "2026-06-01 open Assets:Px QAPX\n"],
  ])("queries the files as written for %s", async (_name, other) => {
    expect(
      await queriedFor({ "main.bean": main(QUOTE), "other.bean": other }),
    ).toEqual([AS_WRITTEN]);
  });

  it("queries one file as written, where load order is line order", async () => {
    expect(
      await queriedFor({
        "main.bean": `${REFUND}${GROCERIES}\n${QUOTE}\n2026-06-01 price QAPX 300 USD\n`,
      }),
    ).toEqual([AS_WRITTEN]);
  });
});
