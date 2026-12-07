import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/335): each file's `option` lines are checked as stock
 * checks them, against that file's own options. The live engine's reading
 * is pinned in `scripts/verify-rustledger.ts`
 * (`verifyIncludedFileOptions`); here the loader is stubbed with one that
 * reads as rustledger 0.24.0 does: it applies every `name_*` option it is
 * handed to every file, and raises E1005 on each `open` whose root none of
 * them names. Stock `bean-check` 3.2.3 reads each ledger below as expected.
 */
const DEFAULT_ROOTS: Record<string, string> = {
  name_assets: "Assets",
  name_liabilities: "Liabilities",
  name_equity: "Equity",
  name_income: "Income",
  name_expenses: "Expenses",
};

function engineErrors(files: Record<string, string>): BeancountError[] {
  const roots = { ...DEFAULT_ROOTS };
  for (const text of Object.values(files)) {
    for (const [, name, value] of text.matchAll(
      /^option "(name_\w+)" "([^"]*)"$/gmu,
    )) {
      roots[name!] = value!;
    }
  }
  const named = Object.values(roots);
  return Object.entries(files).flatMap(([file, text]) =>
    text.split("\n").flatMap((line, index): BeancountError[] => {
      const account = /^\d{4}-\d{2}-\d{2} open (\S+)/u.exec(line)?.[1];
      if (account === undefined || named.includes(account.split(":")[0]!)) {
        return [];
      }
      return [
        {
          message: `Invalid account name "${account}": account must start with one of: ${named.join(", ")}. To use a different root name, rename a type via an option, e.g. \`option "name_income" "Revenue"\``,
          code: "E1005",
          phase: "validate",
          hint: null,
          file,
          line: index + 1,
          column: 1,
          end_line: null,
          end_column: null,
          severity: "error",
        },
      ];
    }),
  );
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        const errors = engineErrors(files);
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => [] as DirectiveJson[],
          expandPads: () => ({
            directives: [] as DirectiveJson[],
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 0,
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

const errorsOf = async (files: Record<string, string>) =>
  (await parseLedgerFilesInProcess(files, "main.bean")).errors.map(
    (error) => `${error.file}:${error.line} ${error.code} ${error.message}`,
  );

beforeEach(() => clearLedgerSnapshotCache());

describe("an included file's option lines", () => {
  it("are reported as stock reports them, in stock's words", async () => {
    expect(
      await errorsOf({
        "main.bean": 'option "operating_currency" "EUR"\ninclude "b.bean"\n',
        "b.bean": [
          'option "bogus_option" "x"',
          'option "plugin" "x"',
          'option "inferred_tolerance_default" "USD"',
          'option "allow_pipe_separator" "TRUE"',
          'option "title" "fine"',
          "",
        ].join("\n"),
      }),
    ).toEqual([
      "b.bean:1 E7001 Invalid option: 'bogus_option'",
      "b.bean:2 E7005 Option 'plugin' may not be set",
      "b.bean:3 E7002 Error for option 'inferred_tolerance_default': Invalid value 'USD'",
      "b.bean:4 E7004 Allowing pipe separator temporarily; this will go away eventually.",
    ]);
  });

  it("rename a root for that file alone", async () => {
    expect(
      await errorsOf({
        "main.bean": 'include "b.bean"\n',
        "b.bean":
          'option "name_assets" "Aktiva"\n\n2026-01-01 open Aktiva:Bank EUR\n',
      }),
    ).toEqual([]);
    expect(
      await errorsOf({
        "main.bean":
          'option "name_assets" "Aktiva"\noption "name_expenses" "Ausgaben"\ninclude "sub/b.bean"\n',
        "sub/b.bean":
          "2026-01-01 open Assets:Bank\n2026-01-01 open Expenses:Food\n",
      }),
    ).toEqual([]);
  });
});

describe("the entry point's root option", () => {
  it("renames from its line on", async () => {
    expect(
      await errorsOf({
        "main.bean":
          '2026-01-01 open Assets:Kasse\noption "name_assets" "Aktiva"\n',
      }),
    ).toEqual([]);
  });

  it("leaves an account no root names an error", async () => {
    const errors = await errorsOf({
      "main.bean": "2026-01-01 open Foo:Bar\n",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^main\.bean:1 E1005 Invalid account name "Foo:Bar"/u,
    );
  });
});
