import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/251): the parse reports each account and option value
 * stock refuses, and never hands the engine a root option stock refuses. The
 * live engine's reading is pinned in `scripts/stock-account-names.ts`; here
 * the loader is stubbed, records what it is handed, opens each `open` line's
 * account, and raises the one error rustledger 0.24.0 raises for a leaf
 * option `收益`. Like it, it reads `Expenses:食物` and an option's root
 * without a word.
 */
const builtFrom: Record<string, string>[] = [];

const opensIn = (source: string): DirectiveJson[] =>
  [...source.matchAll(/^(\d{4}-\d{2}-\d{2}) open (\S+)/gmu)].map(
    ([, date, account]) => ({
      type: "open",
      date: date!,
      account: account!,
      currencies: [],
    }),
  );

const leafError = {
  message: "[E7002] Invalid leaf account name: '收益'",
  code: null,
  phase: null,
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        builtFrom.push(files);
        const read = () => Object.values(files).flatMap(opensIn);
        return {
          isValid: () => true,
          getErrors: () =>
            Object.values(files).some((text) => text.includes('"收益"'))
              ? [leafError]
              : [],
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

describe("an account name stock refuses", () => {
  beforeEach(() => {
    builtFrom.length = 0;
    clearLedgerSnapshotCache();
  });

  const files = {
    "main.bean": [
      'option "name_expenses" "支出"',
      'option "account_current_earnings" "收益"',
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Expenses:食物",
      "2026-01-01 open Expenses:Food:食物",
      "2026-01-01 open Expenses:Еда",
      "",
    ].join("\n"),
  };

  it("is reported at its line, and an option value at the option's, in stock's words", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(
      snapshot.errors.map(
        (error) =>
          `${error.file}:${error.line}:${error.column} ${error.code} ${error.message}`,
      ),
    ).toEqual([
      "main.bean:1:1 E7002 Error for option 'name_expenses': Invalid root account name: '支出'",
      "main.bean:2:1 E7002 Error for option 'account_current_earnings': Invalid leaf account name: '收益'",
      "main.bean:4:17 E1005 Invalid account name: Expenses:食物",
    ]);
    expect(snapshot.valid).toBe(false);
  });

  it("hands the engine the root stock keeps, every line where it was", async () => {
    await parseLedgerFilesInProcess(files, "main.bean");
    expect(builtFrom.length).toBeGreaterThan(0);
    for (const built of builtFrom) {
      expect(built["main.bean"]!.split("\n")).toEqual([
        "",
        'option "account_current_earnings" "收益"',
        ...files["main.bean"].split("\n").slice(2),
      ]);
    }
  });
});
