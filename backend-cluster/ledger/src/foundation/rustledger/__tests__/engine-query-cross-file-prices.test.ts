import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31/177): BQL runs over the materialized stream, not the files
 * as written, when two files quote one commodity on the same day. Stock keeps
 * a day's last quote by line number alone across files; the engine lists a
 * day's prices in load order, so `getprice` and backend-v2's holdings kept the
 * other file's quote. The live check is `verifyHoldingsPriceOrder` in
 * `scripts/verify-rustledger.ts`; here the loader is stubbed and the entry
 * point each query ran against is recorded, as in `engine-query-pad.test.ts`.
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
const MAIN = 'include "prices.bean"\n2026-06-01 price QAPX 150 USD\n';

async function queriedFor(files: Record<string, string>): Promise<string[]> {
  await queryLedgerFilesResultInProcess(files, "main.bean", "SELECT 1");
  return queriedEntryPoints;
}

describe("queryLedgerFilesResultInProcess and one day's prices in two files", () => {
  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
  });

  it("queries the materialized stream when two files quote a commodity on one day", async () => {
    expect(
      await queriedFor({
        "main.bean": MAIN,
        "prices.bean": "2026-06-01 price QAPX 300 USD\n",
      }),
    ).toEqual([MATERIALIZED]);
  });

  // The lexer reads `2026/06/01` and `2026-6-1` as the same day (w31/107).
  it.each(["2026/06/01", "2026-6-1", "\uFEFF2026-06-01"])(
    "sees the included quote dated %j as the same day",
    async (date) => {
      expect(
        await queriedFor({
          "main.bean": MAIN,
          "prices.bean": `${date} price QAPX 300 USD\n`,
        }),
      ).toEqual([MATERIALIZED]);
    },
  );

  it.each([
    ["a quote on another day", "2026-06-02 price QAPX 300 USD\n"],
    ["another commodity's quote", "2026-06-01 price QAPY 300 USD\n"],
    ["no quote", "2026-06-01 open Assets:Px QAPX\n"],
  ])("queries the files as written for %s", async (_name, prices) => {
    expect(
      await queriedFor({ "main.bean": MAIN, "prices.bean": prices }),
    ).toEqual(["main.bean"]);
  });

  it("queries one file as written, where load order is line order", async () => {
    expect(
      await queriedFor({
        "main.bean":
          "2026-06-01 price QAPX 150 USD\n2026-06-01 price QAPX 300 USD\n",
      }),
    ).toEqual(["main.bean"]);
  });
});
