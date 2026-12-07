import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/250): the engine is never handed a directive that writes a
 * futures currency with a digit after its slash (`/6E`), and the parse
 * reports that currency at its line. The live engine's reading is pinned in
 * `scripts/futures-currencies.ts`; here the loader is stubbed, records what
 * it is handed, and reads each `commodity` and `price` line the way
 * rustledger 0.24.0 reads it: `/6E` as `/`, `6` and `E`, so `commodity /6E`
 * declares `E` and `price /6E 1.09 USD` is `price E 6 USD`.
 */
const builtFrom: Record<string, string>[] = [];

/** `currency` as the engine reads it: what follows a slash and its digits. */
const engineCurrency = (currency: string) =>
  currency.replace(/^\/[0-9'._-]+/u, "");

/** The `commodity` and `price` directives the engine reads from `source`. */
const directivesIn = (source: string): DirectiveJson[] =>
  [
    ...source.matchAll(
      /^(\d{4}-\d{2}-\d{2}) (commodity|price) (\S+)(?: (\S+) (\S+))?/gmu,
    ),
  ].map(([, date, type, currency, number, quote]): DirectiveJson => {
    const misread = /^\/[0-9'._-]/u.test(currency!);
    return type === "commodity"
      ? { type: "commodity", date: date!, currency: engineCurrency(currency!) }
      : {
          type: "price",
          date: date!,
          currency: engineCurrency(currency!),
          amount: misread
            ? {
                number: currency!.slice(1).replace(/[A-Z].*$/u, ""),
                currency: number!,
              }
            : { number: number!, currency: quote! },
        };
  });

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        builtFrom.push(files);
        const read = () => Object.values(files).flatMap(directivesIn);
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: read,
          expandPads: () => ({
            directives: read(),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => read().length,
          query: () => ({ columns: [], rows: [], errors: [] }),
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

describe("a futures currency the engine reads as a division", () => {
  beforeEach(() => {
    builtFrom.length = 0;
    clearLedgerSnapshotCache();
  });

  const files = {
    "main.bean": [
      "2026-01-01 commodity /6E",
      '  name: "Euro FX"',
      "2026-01-01 commodity /ESZ26",
      "2026-02-01 price /6E 1.09 USD",
      "2026-02-01 price /ESZ26 5000 USD",
      "",
    ].join("\n"),
  };

  it("is never handed to the engine, so no fraction of its last letters is booked", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(builtFrom.length).toBeGreaterThan(0);
    expect(
      builtFrom.every(
        (built) => !Object.values(built).some((text) => text.includes("/6E")),
      ),
    ).toBe(true);
    expect(
      snapshot.directives.map((directive) =>
        directive.type === "price"
          ? `price ${directive.currency} ${directive.amount.number} ${directive.amount.currency}`
          : directive.type === "commodity"
            ? `commodity ${directive.currency}`
            : directive.type,
      ),
    ).toEqual(["commodity /ESZ26", "price /ESZ26 5000 USD"]);
  });

  it("is reported at its line, naming the currency", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(
      snapshot.errors.map((error) => [
        error.file,
        error.line,
        error.column,
        error.code,
        error.message,
      ]),
    ).toEqual(
      [
        [1, 22],
        [4, 18],
      ].map(([line, column]) => [
        "main.bean",
        line,
        column,
        "P0012",
        'Currency "/6E" cannot be read here yet: the hosted engine needs a capital letter right after "/", not "6"',
      ]),
    );
    expect(snapshot.valid).toBe(false);
  });
});
