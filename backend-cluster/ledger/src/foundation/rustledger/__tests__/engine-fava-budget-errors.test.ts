import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/449: a budget Fava 1.31 cannot read is one of the ledger's
 * errors, as Fava lists it (`FavaLedger.errors`), so the `errors` resource,
 * `checkLedger`, REST and GraphQL report it, and a write that adds one
 * previews `valid: false` and is refused unless `allowInvalid`. Stock
 * `bean-check` reads no `custom` value, and the engine's own `E11001` is a
 * warning, which stays one. The engine is stubbed with what
 * `@rustledger/wasm` returns for each ledger (WASM-free); the live check is
 * `scripts/fava-budget-errors.ts` in `verify:rustledger`.
 */
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: ["USD"],
});
const budget = (interval: string): DirectiveJson => ({
  type: "custom",
  date: "2026-12-01",
  custom_type: "budget",
  values: [
    { type: "account", value: "Expenses:Food:Groceries" },
    { type: "string", value: interval },
    { type: "amount", value: { number: "300.00", currency: "USD" } },
  ],
});

/** The issue's ledger with one budget line, `interval` its interval. */
function repro(interval: string) {
  const line = `2026-12-01 custom "budget" Expenses:Food:Groceries "${interval}" 300.00 USD`;
  return {
    line,
    text: [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food:Groceries USD",
      "",
      line,
      "",
    ].join("\n"),
    directives: [
      open("Assets:Cash"),
      open("Expenses:Food:Groceries"),
      budget(interval),
    ],
    // What the engine reports for it: its own rule, as a warning.
    warnings:
      interval === "montly"
        ? [
            {
              message: `budget directive has an invalid interval "montly" (use daily, weekly, monthly, quarterly or yearly)`,
              code: "E11001",
              phase: "validate",
              hint: null,
              file: "main.bean",
              line: 5,
              column: 1,
              end_line: null,
              end_column: null,
              severity: "warning",
            } as BeancountError,
          ]
        : [],
  };
}

const LEDGERS = { refused: repro("montly"), control: repro("Monthly") };

const engineFor = (text: string) => {
  const found = Object.values(LEDGERS).find((ledger) =>
    text.includes(ledger.line),
  );
  if (found === undefined) throw new Error(`no stub for ${text}`);
  return found;
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const { directives, warnings } = engineFor(files[entryPoint] ?? "");
        const copy = () => structuredClone(directives);
        return {
          isValid: () => true,
          getErrors: (): BeancountError[] => structuredClone(warnings),
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: copy,
          expandPads: () => ({
            directives: copy(),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

beforeEach(() => {
  clearLedgerSnapshotCache();
});

async function read(name: keyof typeof LEDGERS) {
  const snapshot = await parseLedgerFilesInProcess(
    { "main.bean": LEDGERS[name].text },
    "main.bean",
  );
  return {
    valid: snapshot.valid,
    errors: snapshot.errors.map((error) => [
      `${error.file}:${error.line}`,
      error.code,
      error.severity,
      error.message,
    ]),
  };
}

describe("a budget Fava cannot read among the ledger's errors", () => {
  it("lists Fava 1.31's error at the budget's line, beside the engine's warning", async () => {
    expect(await read("refused")).toEqual({
      valid: false,
      errors: [
        [
          "main.bean:5",
          "E11001",
          "warning",
          'budget directive has an invalid interval "montly" (use daily, weekly, monthly, quarterly or yearly)',
        ],
        [
          "main.bean:5",
          "FAVA_BUDGET",
          "error",
          "Failed to parse budget entry: Invalid interval for budget entry",
        ],
      ],
    });
  });

  it("lists nothing for a budget Fava reads", async () => {
    expect(await read("control")).toEqual({ valid: true, errors: [] });
  });
});
