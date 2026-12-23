import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/356: stock fills a posting left blank from its currency group's
 * residual and drops it where the residual is zero, so a tip leg left blank
 * beside two legs that already balance uses no account: bean-check 3.2.3 and
 * Fava 1.31 read it clean, and `auto_accounts` opens nothing for it. The
 * engine checks the transaction as written: the leg's account read never
 * opened, closed or not yet opened, a write preview listed that as new and
 * refused the commit, and the engine's `auto_accounts` opened the account. The
 * engine is stubbed with what `@rustledger/wasm` 0.25.0 returns for each
 * ledger through `engine-compat.ts` (WASM-free); the expected errors and opens are bean-check 3.2.3's,
 * and the live check is `scripts/dropped-blank-postings.ts` in
 * `verify:rustledger`.
 */
type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const AUTO = 'plugin "beancount.plugins.auto_accounts"';
const TIPS = "Expenses:Tips";
const OPENS = [
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Assets:Cash",
];
const COFFEE = [
  '2026-01-02 * "Cafe" "coffee, tip leg left blank"',
  "  Expenses:Food:Coffee  4.50 USD",
  "  Assets:Cash  -4.50 USD",
];
/** The MCP QA run's repro under `head`, its tip leg on `legs`. */
const ledger = (
  head: string[],
  legs: string[] = [`  ${TIPS}`],
  after: string[] = [],
) => [...head, ...OPENS, "", ...COFFEE, ...legs, ...after, ""].join("\n");

const open = (
  date: string,
  account: string,
  currencies: string[] = [],
): DirectiveJson => ({ type: "open", date, account, currencies });
const amount = (
  account: string,
  number: string,
  currency = "USD",
): Posting => ({ account, units: { number, currency } });
const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
  payee?: string,
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  ...(payee === undefined ? {} : { payee }),
  narration,
  tags: [],
  links: [],
  postings,
});
/** The repro as the engine books it: the blank leg is gone. */
const coffee = (...more: Posting[]) =>
  transaction(
    "2026-01-02",
    "coffee, tip leg left blank",
    [
      amount("Expenses:Food:Coffee", "4.50"),
      amount("Assets:Cash", "-4.50"),
      ...more,
    ],
    "Cafe",
  );
const opened = [
  open("2026-01-01", "Expenses:Food:Coffee"),
  open("2026-01-01", "Assets:Cash"),
];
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
  column: line === null ? null : 1,
  end_line: null,
  end_column: null,
  severity,
});
const unopened = (line: number) =>
  engineError("E1001", `Account ${TIPS} was never opened`, line);

/** Each ledger, and what the engine returns for it. */
const LEDGERS: Record<
  string,
  { text: string; directives: DirectiveJson[]; errors: BeancountError[] }
> = {
  // A write gate's ledger before the coffee is added.
  before: {
    text: [...OPENS, ""].join("\n"),
    directives: opened,
    errors: [],
  },
  never: {
    text: ledger([]),
    directives: [...opened, coffee()],
    errors: [unopened(4)],
  },
  closed: {
    text: ledger([`2025-12-01 open ${TIPS}`, `2026-01-01 close ${TIPS}`]),
    directives: [
      open("2025-12-01", TIPS),
      ...opened,
      { type: "close", date: "2026-01-01", account: TIPS },
      coffee(),
    ],
    errors: [
      engineError(
        "E1003",
        `Posting to inactive account ${TIPS} on 2026-01-02 (closed on 2026-01-01)`,
        6,
      ),
    ],
  },
  later: {
    text: ledger([`2026-03-01 open ${TIPS}`]),
    directives: [...opened, coffee(), open("2026-03-01", TIPS)],
    errors: [
      engineError(
        "E1001",
        `Account ${TIPS} used on 2026-01-02 but not opened until 2026-03-01`,
        5,
      ),
    ],
  },
  auto: {
    text: ledger([AUTO, ""]),
    directives: [...opened, open("2026-01-02", TIPS), coffee()],
    errors: [],
  },
  autoLater: {
    text: ledger(
      [AUTO, ""],
      [`  ${TIPS}`],
      ["", '2026-01-10 * "Tip"', `  ${TIPS}  1.00 USD`, "  Assets:Cash"],
    ),
    directives: [
      ...opened,
      open("2026-01-02", TIPS),
      coffee(),
      transaction("2026-01-10", "Tip", [
        amount(TIPS, "1.00"),
        amount("Assets:Cash", "-1.00"),
      ]),
    ],
    errors: [],
  },
  // Controls: hosted read these as stock does before the change.
  eur: {
    text: ledger([`2026-01-01 open ${TIPS} EUR`]),
    directives: [open("2026-01-01", TIPS, ["EUR"]), ...opened, coffee()],
    errors: [],
  },
  leafonly: {
    text: ledger(
      [
        'plugin "beancount.plugins.leafonly"',
        "",
        "2026-01-01 open Expenses:Food",
      ],
      ["  Expenses:Food"],
    ),
    directives: [open("2026-01-01", "Expenses:Food"), ...opened, coffee()],
    errors: [],
  },
  nounused: {
    text: ledger([
      'plugin "beancount.plugins.nounused"',
      "",
      `2026-01-01 open ${TIPS}`,
    ]),
    directives: [open("2026-01-01", TIPS), ...opened, coffee()],
    errors: [engineError("PLUGIN", `Unused account '${TIPS}'`, 3, "warning")],
  },
  // The blank leg balances another currency's group, so stock keeps it.
  filled: {
    text: ledger(
      ["2026-01-01 open Assets:Wallet"],
      ["  Assets:Wallet  -5.00 EUR", `  ${TIPS}`],
    ),
    directives: [
      open("2026-01-01", "Assets:Wallet"),
      ...opened,
      coffee(
        amount("Assets:Wallet", "-5.00", "EUR"),
        amount(TIPS, "5.00", "EUR"),
      ),
    ],
    errors: [unopened(5)],
  },
  // Another posting names the account with an amount.
  amount: {
    text: ledger([], [`  ${TIPS}  0.00 USD`, `  ${TIPS}`]),
    directives: [...opened, coffee(amount(TIPS, "0.00"))],
    errors: [unopened(4)],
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
import { toBeancountErrorsPublic } from "@/features/ledger/service/ledger-data-mappers";
import { newLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";

beforeEach(() => {
  clearLedgerSnapshotCache();
});

async function parsed(name: keyof typeof LEDGERS) {
  return parseLedgerFilesInProcess(
    { "main.bean": LEDGERS[name]!.text },
    "main.bean",
  );
}

async function read(name: keyof typeof LEDGERS) {
  const snapshot = await parsed(name);
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message]),
    opens: snapshot.directives.flatMap((directive) =>
      directive.type === "open" ? [[directive.date, directive.account]] : [],
    ),
  };
}

const OPENED = [
  ["2026-01-01", "Expenses:Food:Coffee"],
  ["2026-01-01", "Assets:Cash"],
];

describe("a blank posting stock drops because its transaction already balances", () => {
  it("reads an account never opened clean (the MCP QA repro)", async () => {
    expect(await read("never")).toEqual({ errors: [], opens: OPENED });
  });

  it("adds no new error to a write preview", async () => {
    const errors = async (name: keyof typeof LEDGERS) =>
      toBeancountErrorsPublic((await parsed(name)).errors);
    expect(
      newLedgerErrors(await errors("before"), await errors("never")),
    ).toEqual([]);
  });

  it("reads a closed account clean", async () => {
    expect((await read("closed")).errors).toEqual([]);
  });

  it("reads an account opened later clean", async () => {
    expect(await read("later")).toEqual({
      errors: [],
      opens: [...OPENED, ["2026-03-01", TIPS]],
    });
  });

  it("is no use auto_accounts opens an account for", async () => {
    expect(await read("auto")).toEqual({ errors: [], opens: OPENED });
  });

  it("leaves auto_accounts to open the account on its first booked posting", async () => {
    expect(await read("autoLater")).toEqual({
      errors: [],
      opens: [...OPENED, ["2026-01-10", TIPS]],
    });
  });
});

describe("what stock reads the same either way", () => {
  it("reads an account open for another currency clean", async () => {
    expect((await read("eur")).errors).toEqual([]);
  });

  it("reads a parent account clean under leafonly", async () => {
    expect((await read("leafonly")).errors).toEqual([]);
  });

  it("reports an opened account it alone names unused under nounused", async () => {
    expect((await read("nounused")).errors).toEqual([
      [3, `Unused account '${TIPS}'`],
    ]);
  });

  it("keeps the error of a blank posting stock fills in another currency", async () => {
    expect((await read("filled")).errors).toEqual([
      [5, `Account ${TIPS} was never opened`],
    ]);
  });

  it("keeps the error where another posting names the account with an amount", async () => {
    expect((await read("amount")).errors).toEqual([
      [4, `Account ${TIPS} was never opened`],
    ]);
  });
});
