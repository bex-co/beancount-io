import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/338: stock's `validate_active_accounts` reads the accounts an entry
 * names as a set, so a transaction that posts to an unopened or closed
 * account twice is one error. The engine checks each posting, and hosted
 * read the same error once per posting: a preview listed it twice, the
 * error counts were inflated, and a write that only changed how many times
 * one transaction names such an account was refused, or let through. The
 * engine is stubbed with what `@rustledger/wasm` 0.25.0 returns for each
 * ledger through `engine-compat.ts` (WASM-free): since 0.25 it reports each
 * account once per entry itself (w6/m14). The expected errors are
 * bean-check 3.2.3's, and the live check is `scripts/inactive-account-errors.ts`
 * in `verify:rustledger`.
 */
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
const close = (date: string, account: string): DirectiveJson => ({
  type: "close",
  date,
  account,
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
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
const engineError = (
  code: string,
  message: string,
  line: number,
): BeancountError => ({
  message,
  code,
  phase: "validate",
  hint: null,
  file: "main.bean",
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});
const unopened = (account: string, line: number) =>
  engineError("E1001", `Account ${account} was never opened`, line);
const closed = (account: string, line: number) =>
  engineError(
    "E1003",
    `Posting to inactive account ${account} on 2026-08-30 (closed on 2026-02-01)`,
    line,
  );

const CASH = "2026-01-01 open Assets:Cash";
const SNACKS = "Expenses:Snacks";

/** Each ledger, and what the engine returns for it. */
const LEDGERS: Record<
  string,
  { text: string; directives: DirectiveJson[]; errors: BeancountError[] }
> = {
  repro: {
    text: [
      CASH,
      "",
      '2026-08-30 * "two lines one unopened account"',
      `  ${SNACKS}  1.00 USD`,
      `  ${SNACKS}  2.00 USD`,
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-08-30", "two lines one unopened account", [
        usd(SNACKS, "1.00"),
        usd(SNACKS, "2.00"),
        usd("Assets:Cash", "-3.00"),
      ]),
    ],
    errors: [unopened(SNACKS, 3)],
  },
  twoAccounts: {
    text: [
      CASH,
      "",
      '2026-08-30 * "two unopened accounts"',
      `  ${SNACKS}  1.00 USD`,
      "  Expenses:Drinks  2.00 USD",
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-08-30", "two unopened accounts", [
        usd(SNACKS, "1.00"),
        usd("Expenses:Drinks", "2.00"),
        usd("Assets:Cash", "-3.00"),
      ]),
    ],
    errors: [unopened("Expenses:Drinks", 3), unopened(SNACKS, 3)],
  },
  three: {
    text: [
      CASH,
      "",
      '2026-08-30 * "three lines"',
      `  ${SNACKS}  1.00 USD`,
      `  ${SNACKS}  2.00 USD`,
      `  ${SNACKS}  3.00 USD`,
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-08-30", "three lines", [
        usd(SNACKS, "1.00"),
        usd(SNACKS, "2.00"),
        usd(SNACKS, "3.00"),
        usd("Assets:Cash", "-6.00"),
      ]),
    ],
    errors: [unopened(SNACKS, 3)],
  },
  closed: {
    text: [
      CASH,
      `2026-01-01 open ${SNACKS}`,
      `2026-02-01 close ${SNACKS}`,
      "",
      '2026-08-30 * "closed twice"',
      `  ${SNACKS}  1.00 USD`,
      `  ${SNACKS}  2.00 USD`,
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      open("2026-01-01", SNACKS),
      close("2026-02-01", SNACKS),
      transaction("2026-08-30", "closed twice", [
        usd(SNACKS, "1.00"),
        usd(SNACKS, "2.00"),
        usd("Assets:Cash", "-3.00"),
      ]),
    ],
    errors: [closed(SNACKS, 5)],
  },
  // The engine words an interpolated posting before the open "never opened"
  // and one with an amount "used on … but not opened until …".
  preOpen: {
    text: [
      CASH,
      `2026-09-01 open ${SNACKS}`,
      "",
      '2026-08-30 * "pre-open interpolated"',
      `  ${SNACKS}  1.00 USD`,
      `  ${SNACKS}`,
      "  Assets:Cash  -5.00 USD",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-08-30", "pre-open interpolated", [
        usd(SNACKS, "1.00"),
        usd(SNACKS, "4.00"),
        usd("Assets:Cash", "-5.00"),
      ]),
      open("2026-09-01", SNACKS),
    ],
    errors: [
      engineError(
        "E1001",
        `Account ${SNACKS} used on 2026-08-30 but not opened until 2026-09-01`,
        4,
      ),
    ],
  },
  sameDay: {
    text: [
      CASH,
      "",
      '2026-08-30 * "a"',
      `  ${SNACKS}  1.00 USD`,
      "  Assets:Cash",
      "",
      '2026-08-30 * "b"',
      `  ${SNACKS}  2.00 USD`,
      `  ${SNACKS}  2.00 USD`,
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-08-30", "a", [
        usd(SNACKS, "1.00"),
        usd("Assets:Cash", "-1.00"),
      ]),
      transaction("2026-08-30", "b", [
        usd(SNACKS, "2.00"),
        usd(SNACKS, "2.00"),
        usd("Assets:Cash", "-4.00"),
      ]),
    ],
    errors: [unopened(SNACKS, 3), unopened(SNACKS, 7)],
  },
  // close_tree's close of the child, which the engine checks since 0.25, as
  // stock does; `postingsAfterCloses` raised its error before (w6/m14).
  closeTree: {
    text: [
      'plugin "beancount.plugins.close_tree"',
      CASH,
      "2026-01-01 open Expenses:Food",
      "2026-01-01 open Expenses:Food:Snacks",
      "2026-02-01 close Expenses:Food",
      "",
      '2026-08-30 * "close_tree twice"',
      "  Expenses:Food:Snacks  1.00 USD",
      "  Expenses:Food:Snacks  2.00 USD",
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      open("2026-01-01", "Expenses:Food"),
      open("2026-01-01", "Expenses:Food:Snacks"),
      close("2026-02-01", "Expenses:Food"),
      close("2026-02-01", "Expenses:Food:Snacks"),
      transaction("2026-08-30", "close_tree twice", [
        usd("Expenses:Food:Snacks", "1.00"),
        usd("Expenses:Food:Snacks", "2.00"),
        usd("Assets:Cash", "-3.00"),
      ]),
    ],
    errors: [closed("Expenses:Food:Snacks", 7)],
  },
  // A write gate's ledgers: one transaction names the account once, then a
  // second transaction is added below it.
  once: {
    text: [
      CASH,
      "",
      '2026-08-30 * "once"',
      `  ${SNACKS}  1.00 USD`,
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-08-30", "once", [
        usd(SNACKS, "1.00"),
        usd("Assets:Cash", "-1.00"),
      ]),
    ],
    errors: [unopened(SNACKS, 3)],
  },
  onceThenAnother: {
    text: [
      CASH,
      "",
      '2026-08-30 * "once"',
      `  ${SNACKS}  1.00 USD`,
      "  Assets:Cash",
      "",
      '2026-08-31 * "another"',
      `  ${SNACKS}  2.00 USD`,
      "  Assets:Cash",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-08-30", "once", [
        usd(SNACKS, "1.00"),
        usd("Assets:Cash", "-1.00"),
      ]),
      transaction("2026-08-31", "another", [
        usd(SNACKS, "2.00"),
        usd("Assets:Cash", "-2.00"),
      ]),
    ],
    errors: [unopened(SNACKS, 3), unopened(SNACKS, 7)],
  },
  // w31-routine/574: date-glued transactions whose elided zero-residual posting
  // stock drops must drop false-positive E1001/E1003 errors identically to
  // spaced transactions.
  gluedBlankUnopened: {
    text: [
      CASH,
      "2026-01-01 open Expenses:Food:Coffee",
      "",
      '2026-12-12*"Glued"',
      "  Expenses:Food:Coffee  5.00 USD",
      "  Assets:Cash          -5.00 USD",
      `  ${SNACKS}`,
      "",
      '2026-12-13txn "Glued txn"',
      "  Expenses:Food:Coffee  6.00 USD",
      "  Assets:Cash          -6.00 USD",
      `  ${SNACKS}`,
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      open("2026-01-01", "Expenses:Food:Coffee"),
      transaction("2026-12-12", "Glued", [
        usd("Expenses:Food:Coffee", "5.00"),
        usd("Assets:Cash", "-5.00"),
      ]),
      transaction("2026-12-13", "Glued txn", [
        usd("Expenses:Food:Coffee", "6.00"),
        usd("Assets:Cash", "-6.00"),
      ]),
    ],
    errors: [unopened(SNACKS, 4), unopened(SNACKS, 9)],
  },
  gluedBlankClosed: {
    text: [
      CASH,
      "2026-01-01 open Expenses:Food:Coffee",
      `2026-01-01 open ${SNACKS}`,
      `2026-02-01 close ${SNACKS}`,
      "",
      '2026/08/30*"Slash glued closed"',
      "  Expenses:Food:Coffee  5.00 USD",
      "  Assets:Cash          -5.00 USD",
      `  ${SNACKS}`,
      "",
      '2026-8-30txn"Unpadded glued closed"',
      "  Expenses:Food:Coffee  6.00 USD",
      "  Assets:Cash          -6.00 USD",
      `  ${SNACKS}`,
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      open("2026-01-01", "Expenses:Food:Coffee"),
      open("2026-01-01", SNACKS),
      close("2026-02-01", SNACKS),
      transaction("2026-08-30", "Slash glued closed", [
        usd("Expenses:Food:Coffee", "5.00"),
        usd("Assets:Cash", "-5.00"),
      ]),
      transaction("2026-08-30", "Unpadded glued closed", [
        usd("Expenses:Food:Coffee", "6.00"),
        usd("Assets:Cash", "-6.00"),
      ]),
    ],
    errors: [closed(SNACKS, 6), closed(SNACKS, 11)],
  },
  gluedRealUnopened: {
    text: [
      CASH,
      "",
      '2026-12-12*"Glued real error"',
      `  ${SNACKS}  5.00 USD`,
      "  Assets:Cash  -5.00 USD",
    ].join("\n"),
    directives: [
      open("2026-01-01", "Assets:Cash"),
      transaction("2026-12-12", "Glued real error", [
        usd(SNACKS, "5.00"),
        usd("Assets:Cash", "-5.00"),
      ]),
    ],
    errors: [unopened(SNACKS, 3)],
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

async function errorsOf(name: keyof typeof LEDGERS) {
  return (
    await parseLedgerFilesInProcess(
      { "main.bean": LEDGERS[name]!.text },
      "main.bean",
    )
  ).errors;
}

async function read(name: keyof typeof LEDGERS) {
  return (await errorsOf(name)).map((error) => [error.line, error.message]);
}

/** The errors a write from `before` to `after` adds, as the gate reads them. */
async function added(
  before: keyof typeof LEDGERS,
  after: keyof typeof LEDGERS,
) {
  return newLedgerErrors(
    toBeancountErrorsPublic(await errorsOf(before)),
    toBeancountErrorsPublic(await errorsOf(after)),
  ).map((error) => [error.source?.lineno, error.message]);
}

describe("one error per account a transaction names while it is not open", () => {
  it("reads two postings to one unopened account as one error (the MCP QA repro)", async () => {
    expect(await read("repro")).toEqual([
      [3, `Account ${SNACKS} was never opened`],
    ]);
  });

  // Stock's order of the two follows PYTHONHASHSEED; the engine's is by name.
  it("still reads two unopened accounts as two errors", async () => {
    expect(await read("twoAccounts")).toEqual([
      [3, "Account Expenses:Drinks was never opened"],
      [3, `Account ${SNACKS} was never opened`],
    ]);
  });

  it("reads three postings to one unopened account as one error", async () => {
    expect(await read("three")).toEqual([
      [3, `Account ${SNACKS} was never opened`],
    ]);
  });

  it("reads two postings to a closed account as one error", async () => {
    expect(await read("closed")).toEqual([
      [
        5,
        `Posting to inactive account ${SNACKS} on 2026-08-30 (closed on 2026-02-01)`,
      ],
    ]);
  });

  it("reads an amount and an interpolated posting before the open as one error", async () => {
    expect(await read("preOpen")).toEqual([
      [
        4,
        `Account ${SNACKS} used on 2026-08-30 but not opened until 2026-09-01`,
      ],
    ]);
  });

  it("keeps one error for each of two same-day transactions", async () => {
    expect(await read("sameDay")).toEqual([
      [3, `Account ${SNACKS} was never opened`],
      [7, `Account ${SNACKS} was never opened`],
    ]);
  });

  it("reads two postings to a child close_tree closed as one error", async () => {
    expect(await read("closeTree")).toEqual([
      [
        7,
        "Posting to inactive account Expenses:Food:Snacks on 2026-08-30 (closed on 2026-02-01)",
      ],
    ]);
  });
});

describe("the write gate over a transaction that names such an account twice", () => {
  it("adds no error when a second posting to the account joins its transaction", async () => {
    expect(await added("once", "repro")).toEqual([]);
  });

  it("adds one when a posting to it leaves and another transaction names it", async () => {
    expect(await added("repro", "onceThenAnother")).toEqual([
      [7, `Account ${SNACKS} was never opened`],
    ]);
  });
});

describe("dropped elided blank postings on date-glued transactions (w31-routine/574)", () => {
  it("drops false-positive E1001 on date-glued * and txn headers", async () => {
    expect(await read("gluedBlankUnopened")).toEqual([]);
  });

  it("drops false-positive E1003 on slash- and unpadded date-glued headers", async () => {
    expect(await read("gluedBlankClosed")).toEqual([]);
  });

  it("keeps a genuine E1001 on a non-elided posting in a date-glued transaction", async () => {
    expect(await read("gluedRealUnopened")).toEqual([
      [3, `Account ${SNACKS} was never opened`],
    ]);
  });
});
