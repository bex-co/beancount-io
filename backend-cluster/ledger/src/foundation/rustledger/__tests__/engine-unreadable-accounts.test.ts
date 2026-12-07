import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/212): the engine is never handed a directive that writes an
 * account part starting where it cannot start one, and the parse reports
 * that account at its line. The live engine's reading is pinned in
 * `scripts/verify-rustledger.ts`; here the loader is stubbed, records what it
 * is handed, and opens each `open` line's account the way rustledger 0.24.0
 * reads it: ended before a `:` and a character other than a letter it reads
 * (`Lu`, `Lt`, `Lo`) or a digit `0-9`.
 */
const builtFrom: Record<string, string>[] = [];

/** The `open` directives the engine reads from `source`, each account cut where it cuts it. */
const opensIn = (source: string): DirectiveJson[] =>
  [...source.matchAll(/^(\d{4}-\d{2}-\d{2}) open (\S+)/gmu)].map(
    ([, date, account]) => ({
      type: "open",
      date: date!,
      account: account!.replace(
        /:(?![\p{Lu}\p{Lt}\p{Lo}0-9])\P{ASCII}.*$/u,
        "",
      ),
      currencies: [],
    }),
  );

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        builtFrom.push(files);
        const read = () => Object.values(files).flatMap(opensIn);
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

describe("an account part that starts where the engine cannot start one", () => {
  beforeEach(() => {
    builtFrom.length = 0;
    clearLedgerSnapshotCache();
  });

  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-08-30 open Assets:Qa:Bank:۱۲۳۴ USD",
      '  qa: "qa-1"',
      "2026-08-30 open Assets:Bank:X١ USD",
      "2026-08-30 open Assets:Qa:Bank:€x USD",
      "",
    ].join("\n"),
  };

  it("is never handed to the engine, so nothing is filed under its parent", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(
      builtFrom.every(
        (built) =>
          !Object.values(built).some(
            (text) => text.includes("۱") || text.includes("€"),
          ),
      ),
    ).toBe(true);
    expect(
      snapshot.directives.map((directive) =>
        directive.type === "open" ? directive.account : directive.type,
      ),
    ).toEqual(["Assets:Cash", "Assets:Bank:X١"]);
  });

  it("is reported at its line, naming the account", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(
      snapshot.errors.map((error) => [
        error.file,
        error.line,
        error.code,
        error.message,
      ]),
    ).toEqual([
      [
        "main.bean",
        2,
        "P0012",
        'Account "Assets:Qa:Bank:۱۲۳۴": a part starting with "۱" cannot be read here; start it with a letter or a digit 0–9',
      ],
      [
        "main.bean",
        5,
        "P0012",
        'Account "Assets:Qa:Bank:€x": a part starting with "€" cannot be read here; start it with a letter or a digit 0–9',
      ],
    ]);
    expect(snapshot.valid).toBe(false);
  });
});
