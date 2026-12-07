import type { LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/348): every way a ledger reaches the engine hands it each
 * comment between a posting and its metadata indented past the posting, so
 * the engine keeps the metadata on the posting, as stock does. The raw engine
 * gives it to the transaction; the live check against stock is
 * `verify:rustledger` (`scripts/posting-comments.ts`). Here the loader is
 * stubbed and records what it is handed.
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
  '2026-01-02 * "Lunch"',
  "  Expenses:Food  10.00 USD",
  "  ; receipt below",
  '    receipt: "r-1"',
  "  Assets:Cash",
  "",
].join("\n");
/** A comment no deeper than the posting above it, as the source writes it. */
const AT_POSTING = /^ {2}; receipt below$/mu;

describe("a comment between a posting and its metadata through the engine", () => {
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
          "SELECT account",
        ),
    ],
    [
      "a count",
      () =>
        countLedgerDirectivesInProcess({ "main.bean": LEDGER }, "main.bean"),
    ],
    ["an entry's block", async () => (await createBookedBlockParser())(LEDGER)],
  ])("hands %s the engine indented past the posting", async (_, run) => {
    await run();
    expect(handed.length).toBeGreaterThan(0);
    expect(handed.filter((text) => AT_POSTING.test(text))).toEqual([]);
    expect(handed.some((text) => text.includes("   ;receipt below\n"))).toBe(
      true,
    );
  });
});
