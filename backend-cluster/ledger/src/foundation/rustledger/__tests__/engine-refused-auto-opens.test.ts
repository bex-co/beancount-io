import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/325: stock books before any plugin runs, so its auto_accounts never
 * reads a transaction it refuses before booking. The engine's auto_accounts
 * opens every account such a transaction names, on its date: hosted listed
 * accounts stock does not have, `nounused` reported each, `leafonly` blamed
 * a valid entry's parent, and a close before the refused entry raised
 * "Posting to inactive account" on it. The engine is stubbed with what
 * `@rustledger/wasm` 0.24.0 returns for each ledger (WASM-free); the expected
 * errors and opens are bean-check 3.2.3's, and the live check is
 * `scripts/auto-accounts-refused.ts` in `verify:rustledger`.
 */
const STOCK = "You may not have more than one auto-posting per currency";
const HEAD = [
  'plugin "beancount.plugins.auto_accounts"',
  'plugin "beancount.plugins.nounused"',
  "",
];
const SPLIT = [
  '2026-08-30 * "Lunch split"',
  "  Expenses:Food:Lunch  10.00 USD",
  "  Assets:Cash:Wallet",
  "  Liabilities:Card",
];

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const open = (date: string, account: string): DirectiveJson => ({
  type: "open",
  date,
  account,
  currencies: [],
});
const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const engineError = (
  code: string,
  message: string,
  line: number | null,
  severity: "error" | "warning" = "error",
): BeancountError => ({
  message,
  code,
  phase: code === "PLUGIN" ? "plugin" : "validate",
  hint: null,
  file: line === null ? null : "main.bean",
  line,
  column: null,
  end_line: null,
  end_column: null,
  severity,
});
const twoMissing = (line: number, date: string, narration: string) => [
  engineError(
    "E3002",
    "Transaction has 2 postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in",
    line,
  ),
  engineError(
    "BOOK",
    `interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (${date}, "${narration}")`,
    null,
  ),
];
const unused = (account: string) =>
  engineError(
    "PLUGIN",
    `Account '${account}' is opened but never used`,
    null,
    "warning",
  );
const split = (date: string, account = "Assets:Cash:Wallet") =>
  transaction(date, "Lunch split", [
    usd("Expenses:Food:Lunch", "10.00"),
    { account },
    { account: "Liabilities:Card" },
  ]);

/** Each ledger, and what the engine returns for it. */
const LEDGERS: Record<
  string,
  { text: string; directives: DirectiveJson[]; errors: BeancountError[] }
> = {
  repro: {
    text: [...HEAD, ...SPLIT].join("\n"),
    directives: [
      open("2026-08-30", "Assets:Cash:Wallet"),
      open("2026-08-30", "Expenses:Food:Lunch"),
      open("2026-08-30", "Liabilities:Card"),
      split("2026-08-30"),
    ],
    errors: [
      ...twoMissing(4, "2026-08-30", "Lunch split"),
      unused("Assets:Cash:Wallet"),
      unused("Expenses:Food:Lunch"),
      unused("Liabilities:Card"),
    ],
  },
  leafonly: {
    text: [
      'plugin "beancount.plugins.auto_accounts"',
      'plugin "beancount.plugins.leafonly"',
      "",
      '2026-08-29 * "Snack"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash:Wallet  -5.00 USD",
      "",
      ...SPLIT,
    ].join("\n"),
    directives: [
      open("2026-08-29", "Assets:Cash:Wallet"),
      open("2026-08-29", "Expenses:Food"),
      transaction("2026-08-29", "Snack", [
        usd("Expenses:Food", "5.00"),
        usd("Assets:Cash:Wallet", "-5.00"),
      ]),
      open("2026-08-30", "Expenses:Food:Lunch"),
      open("2026-08-30", "Liabilities:Card"),
      split("2026-08-30"),
    ],
    errors: twoMissing(8, "2026-08-30", "Lunch split"),
  },
  close: {
    text: [
      'plugin "beancount.plugins.auto_accounts"',
      "",
      "2026-01-04 close Assets:Bank:Checking",
      "",
      '2026-01-05 * "Lunch split"',
      "  Expenses:Food:Lunch  10.00 USD",
      "  Assets:Bank:Checking",
      "  Liabilities:Card",
    ].join("\n"),
    directives: [
      { type: "close", date: "2026-01-04", account: "Assets:Bank:Checking" },
      open("2026-01-05", "Assets:Bank:Checking"),
      open("2026-01-05", "Expenses:Food:Lunch"),
      open("2026-01-05", "Liabilities:Card"),
      split("2026-01-05", "Assets:Bank:Checking"),
    ],
    errors: [
      engineError("E1001", "Account Assets:Bank:Checking was never opened", 3),
      ...twoMissing(5, "2026-01-05", "Lunch split"),
    ],
  },
  cost: {
    text: [
      ...HEAD,
      '2026-08-30 * "Sell"',
      "  Assets:Old:Child  -1 VTI {}",
      "  Assets:Cash:Wallet",
    ].join("\n"),
    directives: [
      open("2026-08-30", "Assets:Cash:Wallet"),
      open("2026-08-30", "Assets:Old:Child"),
      transaction("2026-08-30", "Sell", [
        {
          account: "Assets:Old:Child",
          units: { number: "-1", currency: "VTI" },
          cost: {},
        } as Posting,
        { account: "Assets:Cash:Wallet" },
      ]),
    ],
    errors: [
      engineError(
        "BOOK",
        'interpolation failed: cannot infer currency for posting to account Assets:Cash:Wallet (2026-08-30, "Sell")',
        null,
      ),
      unused("Assets:Cash:Wallet"),
      unused("Assets:Old:Child"),
    ],
  },
  later: {
    text: [
      ...HEAD,
      ...SPLIT,
      "",
      '2026-08-31 * "Lunch"',
      "  Expenses:Food:Lunch  10.00 USD",
      "  Assets:Cash:Wallet",
    ].join("\n"),
    directives: [
      open("2026-08-30", "Assets:Cash:Wallet"),
      open("2026-08-30", "Expenses:Food:Lunch"),
      open("2026-08-30", "Liabilities:Card"),
      split("2026-08-30"),
      transaction("2026-08-31", "Lunch", [
        usd("Expenses:Food:Lunch", "10.00"),
        usd("Assets:Cash:Wallet", "-10.00"),
      ]),
    ],
    errors: [
      ...twoMissing(4, "2026-08-30", "Lunch split"),
      unused("Liabilities:Card"),
    ],
  },
};

const engineFor = (text: string) => {
  const found = Object.values(LEDGERS).find((ledger) => ledger.text === text);
  if (found === undefined) throw new Error(`no stub for ${text}`);
  return found;
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const { directives, errors } = engineFor(files[entryPoint] ?? "");
        const copy = () => structuredClone(directives);
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors.map((error) => ({ ...error })),
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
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
    { "main.bean": LEDGERS[name]!.text },
    "main.bean",
  );
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message]),
    opens: snapshot.directives.flatMap((directive) =>
      directive.type === "open" ? [[directive.date, directive.account]] : [],
    ),
    closes: snapshot.directives.flatMap((directive) =>
      directive.type === "close" ? [[directive.date, directive.account]] : [],
    ),
  };
}

describe("auto_accounts over a transaction stock refuses before booking", () => {
  it("opens none of its accounts, and nounused reports none (the MCP QA repro)", async () => {
    expect(await read("repro")).toEqual({
      errors: [[7, STOCK]],
      opens: [],
      closes: [],
    });
  });

  it("leaves a valid entry's account a leaf under leafonly", async () => {
    expect(await read("leafonly")).toEqual({
      errors: [[11, STOCK]],
      opens: [
        ["2026-08-29", "Assets:Cash:Wallet"],
        ["2026-08-29", "Expenses:Food"],
      ],
      closes: [],
    });
  });

  it("raises no inactive-account error on it after a close of its account", async () => {
    expect(await read("close")).toEqual({
      errors: [[8, STOCK]],
      opens: [["2026-01-04", "Assets:Bank:Checking"]],
      closes: [["2026-01-04", "Assets:Bank:Checking"]],
    });
  });

  it("opens neither account of a {} cost whose currency nothing gives", async () => {
    expect(await read("cost")).toEqual({
      errors: [[5, "Failed to categorize posting 1"]],
      opens: [],
      closes: [],
    });
  });

  it("opens an account it names first on the booked entry's date", async () => {
    expect(await read("later")).toEqual({
      errors: [[7, STOCK]],
      opens: [
        ["2026-08-31", "Assets:Cash:Wallet"],
        ["2026-08-31", "Expenses:Food:Lunch"],
      ],
      closes: [],
    });
  });
});
