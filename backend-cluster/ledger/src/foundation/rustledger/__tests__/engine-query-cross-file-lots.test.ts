import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31/178): BQL runs over the materialized stream, not the files
 * as written, when the engine would book a day's lots from two files in
 * another order than stock. The engine books in load order, so BQL over the
 * files took another lot than the snapshot, which books in stock's order. The
 * live check is `verifyCrossFileLotOrder` in `scripts/verify-rustledger.ts`;
 * here the loader is stubbed and the entry point each query ran against is
 * recorded, as in `engine-query-cross-file-prices.test.ts`.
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
const buy = (cost: number) =>
  `2026-03-02 * "buy at ${cost}"\n  Assets:Broker  5 QAVTI {${cost} USD}\n  Equity:Funding\n`;
const MAIN = `include "lots.bean"\n\n${buy(100)}`;

async function queriedFor(files: Record<string, string>): Promise<string[]> {
  await queryLedgerFilesResultInProcess(files, "main.bean", "SELECT 1");
  return queriedEntryPoints;
}

describe("queryLedgerFilesResultInProcess and one day's lots in two files", () => {
  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
  });

  it("queries the materialized stream when the engine books them out of stock's order", async () => {
    expect(
      await queriedFor({ "main.bean": MAIN, "lots.bean": buy(200) }),
    ).toEqual([MATERIALIZED]);
  });

  it.each([
    ["an included lot on a later line", `;\n;\n;\n;\n;\n${buy(200)}`],
    ["a lot on another day", buy(200).replace("2026-03-02", "2026-03-03")],
    ["another account's lot", buy(200).replace("Broker", "Ira")],
  ])("queries the files as written for %s", async (_name, lots) => {
    expect(await queriedFor({ "main.bean": MAIN, "lots.bean": lots })).toEqual([
      "main.bean",
    ]);
  });
});
