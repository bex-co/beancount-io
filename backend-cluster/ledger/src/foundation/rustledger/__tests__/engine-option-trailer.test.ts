import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/184). The live WASM parse needs `--experimental-vm-modules`
 * (see `loader.ts`), so the loader is stubbed with one that applies options as
 * rustledger 0.24 does: every `option "operating_currency"` line in every file
 * it is handed, text after the value or not. The live run is in
 * `scripts/verify-rustledger.ts`.
 *
 * - Text after an option's value is a syntax error in stock Beancount 3.2.3,
 *   which applies no option from that line, in the entry file or an included
 *   one. The engine never sees the line, and the check reports stock's error.
 * - The BQL `value()` target check knows an operating currency declared only
 *   in an included file, as `/options` lists it.
 */
const ENGINE_OPTION = /^[ \t]*option[ \t]*"operating_currency"[ \t]*"([^"]*)"/u;

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        const currencies = Object.values(files).flatMap((text) =>
          text.split("\n").flatMap((line) => {
            const currency = ENGINE_OPTION.exec(line)?.[1];
            return currency === undefined ? [] : [currency];
          }),
        );
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({
              title: null,
              operating_currencies: currencies,
            }) as LedgerOptions,
          getDirectives: () => [] as DirectiveJson[],
          expandPads: () => ({
            directives: [] as DirectiveJson[],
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
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

beforeEach(() => {
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

describe("an option line with text after its value", () => {
  // Stock 3.2.3's loader on the same files: ['GBP', 'EUR'], and a syntax
  // error on each line with text after the value.
  const files = {
    "main.bean": [
      'option "operating_currency" "GBP"',
      'option "operating_currency" "CHF" "USD"',
      'include "b.bean"',
      "",
    ].join("\n"),
    "b.bean": [
      'option "operating_currency" "EUR"',
      'option "operating_currency" "JPY" extra',
      "",
    ].join("\n"),
  };

  it("applies no option, in the entry file or an included one", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(snapshot.options.operating_currencies).toEqual(["GBP", "EUR"]);
  });

  it("is reported where stock reports it", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(
      snapshot.errors.map((error) => [error.file, error.line, error.message]),
    ).toEqual([
      [
        "main.bean",
        2,
        "syntax error, unexpected STRING, expecting end of file or EOL: nothing may follow an option's name and value, so the option is not applied",
      ],
      ["b.bean", 2, "Invalid token: 'extra'"],
    ]);
    expect(snapshot.valid).toBe(false);
  });
});

describe("a value() target declared only in an included file", () => {
  const files = (settings: string) => ({
    "main.bean": 'include "settings.bean"\n2026-01-01 open Assets:Bank\n',
    "settings.bean": settings,
  });

  it("is a currency the ledger knows, as /options lists it", async () => {
    const result = await queryLedgerFilesResultInProcess(
      files('option "operating_currency" "CHF"\n'),
      "main.bean",
      "SELECT value(position, 'CHF') FROM postings",
    );
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([["1"]]);
  });

  it("is still refused when no file declares it", async () => {
    const result = await queryLedgerFilesResultInProcess(
      files('option "operating_currency" "CHF" "USD"\n'),
      "main.bean",
      "SELECT value(position, 'CHF') FROM postings",
    );
    expect(result.rows).toEqual([]);
    expect(result.errors.map((error) => error.message)).toEqual([
      expect.stringContaining('value() target "CHF" is not a currency'),
    ]);
  });
});
