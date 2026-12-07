import type { LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/347): every way a ledger reaches the engine hands it each
 * stray `\r` as the space stock reads it as. The raw engine refuses one as
 * `parse error: unexpected input`; the live check against stock bean-check
 * is `verify:rustledger` (`scripts/stray-carriage-returns.ts`). Here the
 * loader is stubbed and records what it is handed.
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
  '2026-01-05 * "Cafe" "Coffee"',
  "  Expenses:Food  5.00 USD",
  "  Assets:Cash",
  "",
  "2026-01-06 price\rEUR 1.10 USD",
  "",
].join("\r\r\n");
const STRAY_CR = /\r(?!\n)/u;

describe("a stray carriage return through the engine", () => {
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
  ])("hands %s the engine as spaces", async (_, run) => {
    await run();
    expect(handed.length).toBeGreaterThan(0);
    expect(handed.filter((text) => STRAY_CR.test(text))).toEqual([]);
    expect(
      handed.some((text) => text.includes("2026-01-06 price EUR 1.10 USD")),
    ).toBe(true);
  });

  it("reads the source for stock's errors as the engine is handed it", async () => {
    // Stock refuses an option with text after its value on a `\r\r\n`
    // line as on a `\n` one; read with the `\r`, the text ran past no line
    // end and the error went unreported.
    const { errors } = await parseLedgerFilesInProcess(
      { "main.bean": `option "title" "x" 2026\r\r\n${LEDGER}` },
      "main.bean",
    );
    expect(errors.map(({ line, message }) => [line, message])).toEqual([
      [
        1,
        expect.stringMatching(
          /^syntax error, unexpected NUMBER, expecting end of file or EOL\b/u,
        ),
      ],
    ]);
  });
});
