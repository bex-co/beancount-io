import type { LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/417): every way a ledger reaches the engine hands it a
 * transaction's header with each repeated tag or link blank, so the engine
 * reads the set stock reads. The raw engine keeps the repeat; the live check
 * against stock is `verify:rustledger` (`scripts/repeated-header-tags.ts`).
 * Here the loader is stubbed and records what it is handed.
 */
const handed: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        handed.push(...Object.values(files));
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => [],
          expandPads: () => ({
            directives: [],
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 0,
          query: () => ({ columns: ["value"], rows: [["1"]], errors: [] }),
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  countLedgerDirectivesInProcess,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";
import { createBookedBlockParser } from "@/foundation/rustledger/booked-block-parser";

const LEDGER = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
  '2026-09-05 * "Cafe" #trip #trip ^inv-1 ^inv-1',
  "  Expenses:Food  10.00 USD",
  "  Assets:Cash",
  "",
].join("\n");
/** The header as the source writes it, the repeats in. */
const REPEATED = /#trip #trip|\^inv-1 \^inv-1/u;

describe("a transaction header's repeated tag through the engine", () => {
  beforeEach(() => {
    handed.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  it.each([
    [
      "a parse",
      () =>
        parseLedgerFilesInProcess({ "main.bean": LEDGER }, "main.bean", {
          includeSourceDetails: true,
        }),
    ],
    [
      "a query",
      () =>
        queryLedgerFilesResultInProcess(
          { "main.bean": LEDGER },
          "main.bean",
          "SELECT tags",
        ),
    ],
    [
      "a count",
      () =>
        countLedgerDirectivesInProcess({ "main.bean": LEDGER }, "main.bean"),
    ],
    ["an entry's block", async () => (await createBookedBlockParser())(LEDGER)],
  ])("hands %s the engine each tag and link once", async (_, run) => {
    await run();
    expect(handed.length).toBeGreaterThan(0);
    expect(handed.filter((text) => REPEATED.test(text))).toEqual([]);
    expect(
      handed.some((text) =>
        text.includes('2026-09-05 * "Cafe" #trip       ^inv-1       \n'),
      ),
    ).toBe(true);
  });
});
