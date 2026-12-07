import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { stockPrintResult } from "@/foundation/rustledger/stock-print";
import { LedgerShellService } from "../ledger-shell-service";

/**
 * w31-routine/418: plain `PRINT` as text is Beancount, as stock beanquery 0.2.0's
 * shell writes it (`printer.print_entries`), not a one-column table padded to
 * its longest directive. REST text, GraphQL `queryShellText` and MCP
 * `runBqlQuery` all read this text through backend-v2. The engine is mocked
 * with the rows `stockPrintResult` answers for the snapshot of `SOURCE`
 * (WASM-free); the live check is `scripts/stock-print.ts`.
 */

const queryLedgerFilesResultMock = jest.fn();

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  queryLedgerFilesResult: (...args: unknown[]) =>
    queryLedgerFilesResultMock(...args),
}));
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

const SOURCE = `2026-01-01 commodity HOOL
2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Stock HOOL
2026-01-01 open Equity:Opening-Balances
2026-01-02 * "Opening"
  Assets:Cash   100.00 USD
  Equity:Opening-Balances
2026-01-03 price HOOL 10.00 USD
2026-01-03 price HOOL 11.00 USD
2026-01-04 * "Buy" #tag
  Assets:Stock   2 HOOL {10.00 USD}
  Assets:Cash
2026-01-05 balance Assets:Cash 80.00 USD
`;

/** `bean-query main.bean PRINT` on `SOURCE`, verbatim. */
const STOCK = `2026-01-01 open Assets:Cash                                     USD
2026-01-01 open Assets:Stock                                    HOOL
2026-01-01 open Equity:Opening-Balances

2026-01-01 commodity HOOL

2026-01-02 * "Opening"
  Assets:Cash               100.00 USD
  Equity:Opening-Balances  -100.00 USD

2026-01-03 price HOOL                                10.00 USD
2026-01-03 price HOOL                                11.00 USD

2026-01-04 * "Buy" #tag
  Assets:Stock       2 HOOL {10.00 USD, 2026-01-04}
  Assets:Cash   -20.00 USD

2026-01-05 balance Assets:Cash                                     80.00 USD
`;

const open = (account: string, currency?: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: currency ? [currency] : [],
});
const price = (number: string): DirectiveJson => ({
  type: "price",
  date: "2026-01-03",
  currency: "HOOL",
  amount: { number, currency: "USD" },
});

/** The snapshot's entries for `SOURCE`, in stock's order. */
const SNAPSHOT: DirectiveJson[] = [
  open("Assets:Cash", "USD"),
  open("Assets:Stock", "HOOL"),
  open("Equity:Opening-Balances"),
  { type: "commodity", date: "2026-01-01", currency: "HOOL" },
  {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    narration: "Opening",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Cash",
        units: { number: "100.00", currency: "USD" },
      },
      {
        account: "Equity:Opening-Balances",
        units: { number: "-100.00", currency: "USD" },
      },
    ],
  },
  price("10.00"),
  price("11.00"),
  {
    type: "transaction",
    date: "2026-01-04",
    flag: "*",
    narration: "Buy",
    tags: ["tag"],
    links: [],
    postings: [
      {
        account: "Assets:Stock",
        units: { number: "2", currency: "HOOL" },
        cost: {
          number: { kind: "per_unit", value: "10.00" },
          currency: "USD",
          date: "2026-01-04",
        },
      },
      {
        account: "Assets:Cash",
        units: { number: "-20.00", currency: "USD" },
      },
    ],
  },
  {
    type: "balance",
    date: "2026-01-05",
    account: "Assets:Cash",
    amount: { number: "80.00", currency: "USD" },
  },
];

const files = { "main.bean": SOURCE };
const loadFiles = jest.mocked(loadCachedFileMapForRepo);

function makeService() {
  return new LedgerShellService(
    { getPublicApiClient: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
  );
}

const params = { ledgerId: "synthetic/print-text", userId: undefined };

/**
 * Each line with the spaces that align a column collapsed: a posting's amount
 * column is the hosted printer's, as w31-routine/322 left it. Blank lines stay.
 */
const collapsed = (text: string): string[] =>
  text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => line.replace(/(\S) {2,}/g, "$1 ").trimEnd());

describe("plain PRINT as text (w31-routine/418)", () => {
  beforeEach(() => {
    loadFiles.mockReset();
    loadFiles.mockResolvedValue({
      files,
      entryPoint: "main.bean",
      sourceFiles: ["main.bean"],
      repoPaths: ["main.bean"],
      managedPrices: [],
      managedPricePaths: [],
      ref: "HEAD",
    } as never);
    queryLedgerFilesResultMock.mockReset();
    queryLedgerFilesResultMock.mockResolvedValue(
      stockPrintResult(SNAPSHOT, files, "main.bean"),
    );
  });

  it.each(["PRINT", "print;", "PRINT /* the whole ledger */"])(
    "%p writes the directives as stock's beancount format does",
    async (query) => {
      const { text, rowCount } = await makeService().queryShellText({
        ...params,
        query,
      });

      expect(rowCount).toBe(SNAPSHOT.length);
      // The directives, their order and the blank lines between them; no
      // header, no rule, no padding.
      expect(collapsed(text)).toEqual(collapsed(STOCK));
      expect(text).not.toMatch(/ $/m);
      expect(text.endsWith("\n")).toBe(true);
      expect(text.endsWith("\n\n")).toBe(false);
      // Whole lines outside a transaction are stock's, spaces included.
      expect(text).toContain(
        "2026-01-01 open Assets:Cash                                     USD\n" +
          "2026-01-01 open Assets:Stock                                    HOOL\n" +
          "2026-01-01 open Equity:Opening-Balances\n\n" +
          "2026-01-01 commodity HOOL\n\n",
      );
    },
  );

  it("keeps the structured result one directive per row", async () => {
    const shell = await makeService().queryShell({ ...params, query: "PRINT" });

    expect(shell.table?.types).toEqual([{ name: "directive", dtype: "str" }]);
    expect(shell.table?.rows).toHaveLength(SNAPSHOT.length);
    expect(shell.table?.rows.map(([cell]) => collapsed(String(cell)))).toEqual(
      STOCK.split(/\n+(?=\d{4}-\d{2}-\d{2} )/).map(collapsed),
    );
  });

  it("an empty ledger prints no text", async () => {
    queryLedgerFilesResultMock.mockResolvedValue(
      stockPrintResult([], files, "main.bean"),
    );
    await expect(
      makeService().queryShellText({ ...params, query: "PRINT" }),
    ).resolves.toEqual({ text: "", rowCount: 0 });
  });
});
