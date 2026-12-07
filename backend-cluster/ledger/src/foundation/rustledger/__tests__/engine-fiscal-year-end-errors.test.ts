import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/326: a `fiscal-year-end` Fava option hosted cannot read is one of the
 * ledger's errors, as Fava 1.31 lists it (`FavaLedger.errors`), so the
 * `errors` resource, `checkLedger`, REST and GraphQL report it, and a write
 * that adds one previews `valid: false`. Stock `bean-check` reads no custom
 * value and stays clean. The engine is stubbed with what `@rustledger/wasm`
 * returns for each ledger (WASM-free); the live check is
 * `scripts/fiscal-year-end-unreadable.ts` in `verify:rustledger`.
 */
const option = (value: string, name = "fiscal-year-end"): DirectiveJson => ({
  type: "custom",
  date: "2020-01-01",
  custom_type: "fava-option",
  values: [
    { type: "string", value: name },
    { type: "string", value },
  ],
});
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies: ["USD"],
});
const food = (
  date: string,
  narration: string,
  amount: string,
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: [
    { account: "Expenses:Food", units: { number: amount, currency: "USD" } },
    {
      account: "Assets:Checking",
      units: { number: `-${amount}`, currency: "USD" },
    },
  ],
});

/** The issue's synthetic repro, with `line` as its option line. */
function repro(line: string, directive: DirectiveJson) {
  return {
    line,
    text: [
      'option "operating_currency" "USD"',
      line,
      "2024-01-01 open Assets:Checking USD",
      "2024-01-01 open Expenses:Food USD",
      "",
      '2025-12-31 * "in FY2026"',
      "  Expenses:Food  31.00 USD",
      "  Assets:Checking  -31.00 USD",
      "",
      '2026-10-01 * "in FY2027"',
      "  Expenses:Food  10.00 USD",
      "  Assets:Checking  -10.00 USD",
      "",
    ].join("\n"),
    directives: [
      directive,
      open("Assets:Checking"),
      open("Expenses:Food"),
      food("2025-12-31", "in FY2026", "31.00"),
      food("2026-10-01", "in FY2027", "10.00"),
    ],
  };
}

const LEDGERS = {
  invalid: repro(
    '2020-01-01 custom "fava-option" "fiscal-year-end" "06-31"',
    option("06-31"),
  ),
  misspelled: repro(
    '2020-01-01 custom "fava-option" "fiscal-year-ends" "06-30"',
    option("06-30", "fiscal-year-ends"),
  ),
  control: repro(
    '2020-01-01 custom "fava-option" "fiscal-year-end" "06-30"',
    option("06-30"),
  ),
};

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
        const { directives } = engineFor(files[entryPoint] ?? "");
        const copy = () => structuredClone(directives);
        return {
          isValid: () => true,
          getErrors: (): BeancountError[] => [],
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
      error.file,
      error.line,
      error.message,
    ]),
  };
}

describe("an unreadable fiscal-year-end among the ledger's errors", () => {
  it("lists Fava 1.31's error at the option's line (the issue's repro)", async () => {
    expect(await read("invalid")).toEqual({
      valid: false,
      errors: [
        [
          "main.bean",
          2,
          "Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '06-31'.",
        ],
      ],
    });
  });

  it("lists a misspelled name as Fava's unknown option", async () => {
    expect(await read("misspelled")).toEqual({
      valid: false,
      errors: [
        [
          "main.bean",
          2,
          "Failed to parse fava-option entry: Unknown option `fiscal_year_ends`",
        ],
      ],
    });
  });

  it("lists nothing for a year end that reads", async () => {
    expect(await read("control")).toEqual({ valid: true, errors: [] });
  });
});
