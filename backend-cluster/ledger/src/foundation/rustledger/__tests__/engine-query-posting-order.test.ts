import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/324): BQL runs over the materialized stream, where the
 * snapshot lists a two-currency transaction's postings one currency group at
 * a time as stock does, when the snapshot moved one. Every other ledger is
 * queried as written. The live check is `verifyStockPostingOrder` in
 * `scripts/`; here the loader is stubbed to book the transaction as the
 * engine does, and the entry point each query ran against is recorded, as in
 * `engine-query-cross-file-order.test.ts`.
 */
const queriedEntryPoints: string[] = [];
/** The postings the stubbed engine books the one transaction with. */
let mockBooked: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => {
  const directives = (): DirectiveJson[] =>
    mockBooked.length === 0
      ? []
      : [
          {
            type: "transaction",
            date: "2026-08-30",
            flag: "*",
            narration: "qa",
            tags: [],
            links: [],
            postings: mockBooked.map((text) => {
              const [account, number, currency] = text.split(" ");
              return {
                account: account!,
                units: { number: number!, currency: currency! },
              };
            }),
          },
        ];
  return {
    loadRustledger: async () => ({
      Ledger: {
        fromFiles: (_files: unknown, entryPoint: string) => ({
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: directives,
          expandPads: () => ({
            directives: directives(),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => (mockBooked.length === 0 ? 0 : 1),
          query: () => {
            queriedEntryPoints.push(entryPoint);
            return { columns: ["value"], rows: [["1"]], errors: [] };
          },
          free: () => undefined,
        }),
      },
    }),
  };
});

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

const MATERIALIZED = "__plugin_transformed__.bean";
const AS_WRITTEN = "main.bean";

async function queriedFor(
  files: Record<string, string>,
  booked: string[],
): Promise<string[]> {
  mockBooked = booked;
  await queryLedgerFilesResultInProcess(files, "main.bean", "SELECT 1");
  return queriedEntryPoints;
}

const transaction = (...postings: string[]) =>
  `2026-08-30 * "qa"\n${postings.map((line) => `  ${line}\n`).join("")}`;

const INTERLEAVED = transaction(
  "Assets:A  10 USD",
  "Assets:B  5 EUR",
  "Assets:C  -10 USD",
  "Assets:D  -5 EUR",
);
const BOOKED = [
  "Assets:A 10 USD",
  "Assets:B 5 EUR",
  "Assets:C -10 USD",
  "Assets:D -5 EUR",
];

describe("queryLedgerFilesResultInProcess and a transaction in two currencies", () => {
  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
  });

  it("queries the materialized stream for a blank leg filled per currency", async () => {
    expect(
      await queriedFor(
        {
          "main.bean": transaction(
            "Assets:Usd  100.00 USD",
            "Assets:Eur  50.00 EUR",
            "Equity:Opening",
          ),
        },
        [
          "Assets:Usd 100.00 USD",
          "Assets:Eur 50.00 EUR",
          "Equity:Opening -100.00 USD",
          "Equity:Opening -50.00 EUR",
        ],
      ),
    ).toEqual([MATERIALIZED]);
  });

  it("queries the materialized stream for postings interleaved", async () => {
    expect(await queriedFor({ "main.bean": INTERLEAVED }, BOOKED)).toEqual([
      MATERIALIZED,
    ]);
  });

  it("reads an included file", async () => {
    expect(
      await queriedFor(
        { "main.bean": 'include "other.bean"\n', "other.bean": INTERLEAVED },
        BOOKED,
      ),
    ).toEqual([MATERIALIZED]);
  });

  it.each([
    ["one currency", ["Expenses:Fees  2.00 USD", "Assets:Usd"]],
    [
      "each currency in one run",
      [
        "Assets:A  10 USD",
        "Assets:C  -10 USD",
        "Assets:B  5 EUR",
        "Assets:D  -5 EUR",
      ],
    ],
    ["a price conversion", ["Assets:Eur  90.00 EUR @ 1.10 USD", "Assets:Usd"]],
  ])("queries the files as written for %s", async (_name, postings) => {
    expect(
      await queriedFor({ "main.bean": transaction(...postings) }, []),
    ).toEqual([AS_WRITTEN]);
  });

  it("queries the files as written when the snapshot moved no posting", async () => {
    // The text may be listed in another order, but the booked postings are
    // not the written ones, so the snapshot keeps the engine's order.
    expect(
      await queriedFor({ "main.bean": INTERLEAVED }, [
        "Assets:A 10 USD",
        "Assets:B 5 EUR",
      ]),
    ).toEqual([AS_WRITTEN]);
  });
});
