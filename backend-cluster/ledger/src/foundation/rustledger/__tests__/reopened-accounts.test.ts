import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/454: stock's `validate_active_accounts` adds an account to its
 * active set at each `open` and removes it at each `close`, so an `open`
 * after a close makes the account active again, and bean-check 3.2.3 reports
 * that open once ("Duplicate open directive"). `@rustledger/wasm` 0.24.0 kept
 * the account closed for good: every later posting read "Posting to inactive
 * account", and a write that posted to the account was refused. The engine is
 * stubbed with what 0.24.0 returns for each ledger (WASM-free); the lines and
 * the number of errors expected are bean-check's on the same text. The live
 * check is `scripts/reopened-accounts.ts` in `verify:rustledger`.
 */
type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const COFFEE = "Expenses:Coffee";
const open = (date: string, account: string): DirectiveJson => ({
  type: "open",
  date,
  account,
  currencies: ["USD"],
});
const close = (date: string, account: string): DirectiveJson => ({
  type: "close",
  date,
  account,
});
const pad = (date: string, account: string): DirectiveJson => ({
  type: "pad",
  date,
  account,
  source_account: "Equity:Opening",
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const coffee = (date: string): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "Coffee",
  tags: [],
  links: [],
  postings: [usd(COFFEE, "4.00"), usd("Assets:Cash", "-4.00")],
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
const alreadyOpen = (line: number) =>
  engineError(
    "E1002",
    `Account ${COFFEE} is already open (opened on 2026-01-01)`,
    line,
  );
const inactive = (date: string, line: number, closed = "2026-06-30") =>
  engineError(
    "E1003",
    `Posting to inactive account ${COFFEE} on ${date} (closed on ${closed})`,
    line,
  );
const padError = (line: number) =>
  engineError(
    "E1003",
    `Invalid reference to inactive account '${COFFEE}'`,
    line,
  );

/** The note's repro: Expenses:Coffee closed, then opened a second time. */
const BASE_LINES = [
  "2026-01-01 open Assets:Cash USD",
  `2026-01-01 open ${COFFEE} USD`,
  "2026-01-01 open Equity:Opening USD",
  "",
  '2026-01-02 * "Opening"',
  "  Assets:Cash 100.00 USD",
  "  Equity:Opening",
  "",
  `2026-06-30 close ${COFFEE}`,
  "",
  `2026-09-01 open ${COFFEE} USD`,
];
const BASE_DIRECTIVES: DirectiveJson[] = [
  open("2026-01-01", "Assets:Cash"),
  open("2026-01-01", COFFEE),
  open("2026-01-01", "Equity:Opening"),
  {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    narration: "Opening",
    tags: [],
    links: [],
    postings: [usd("Assets:Cash", "100.00"), usd("Equity:Opening", "-100.00")],
  },
  close("2026-06-30", COFFEE),
  open("2026-09-01", COFFEE),
];
const coffeeLines = (date: string) => [
  "",
  `${date} * "Coffee"`,
  `  ${COFFEE} 4.00 USD`,
  "  Assets:Cash",
];

/** Each ledger, and what the engine returns for it. */
const LEDGERS: Record<
  string,
  { text: string; directives: DirectiveJson[]; errors: BeancountError[] }
> = {
  repro: {
    text: BASE_LINES.join("\n"),
    directives: BASE_DIRECTIVES,
    errors: [alreadyOpen(11)],
  },
  oneCoffee: {
    text: [...BASE_LINES, ...coffeeLines("2026-09-15")].join("\n"),
    directives: [...BASE_DIRECTIVES, coffee("2026-09-15")],
    errors: [alreadyOpen(11), inactive("2026-09-15", 13)],
  },
  twoCoffees: {
    text: [
      ...BASE_LINES,
      ...coffeeLines("2026-09-15"),
      ...coffeeLines("2026-10-15"),
    ].join("\n"),
    directives: [
      ...BASE_DIRECTIVES,
      coffee("2026-09-15"),
      coffee("2026-10-15"),
    ],
    errors: [
      alreadyOpen(11),
      inactive("2026-09-15", 13),
      inactive("2026-10-15", 17),
    ],
  },
  // A posting between the close and the second open: stock reports it.
  control: {
    text: [
      ...BASE_LINES.slice(0, 10),
      ...coffeeLines("2026-07-15").slice(1),
      "",
      BASE_LINES[10]!,
    ].join("\n"),
    directives: [
      ...BASE_DIRECTIVES.slice(0, 5),
      coffee("2026-07-15"),
      open("2026-09-01", COFFEE),
    ],
    errors: [inactive("2026-07-15", 11), alreadyOpen(15)],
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
import { inactivePads } from "../generated-closes";
import { withReopenedAccounts } from "../reopened-accounts";
import { withValidationErrorHints } from "../validation-error-hints";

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

const OPENED_AGAIN = `Account ${COFFEE} is opened again after its close on 2026-06-30`;

describe("an account opened again after its close, as bean-check reads it", () => {
  it("reads the repro as one error, at the second open, naming the close", async () => {
    const [error, ...rest] = await errorsOf("repro");
    expect(rest).toEqual([]);
    expect([error!.line, error!.code, error!.message]).toEqual([
      11,
      "E1002",
      OPENED_AGAIN,
    ]);
    expect(error!.hint).toBe(
      `Beancount reads ${COFFEE} as open again from here, but allows one open per account. Delete this open and the close on 2026-06-30 to keep the account open throughout, or open a new account.`,
    );
  });

  it("reads postings after the second open as active", async () => {
    expect(await read("oneCoffee")).toEqual([[11, OPENED_AGAIN]]);
    expect(await read("twoCoffees")).toEqual([[11, OPENED_AGAIN]]);
  });

  it("still reports a posting between the close and the second open", async () => {
    expect(await read("control")).toEqual([
      [
        11,
        `Posting to inactive account ${COFFEE} on 2026-07-15 (closed on 2026-06-30)`,
      ],
      [15, OPENED_AGAIN],
    ]);
  });

  it("lets a write post to the account again, as stock adds no error", async () => {
    const added = newLedgerErrors(
      toBeancountErrorsPublic(await errorsOf("repro")),
      toBeancountErrorsPublic(await errorsOf("oneCoffee")),
    );
    expect(added).toEqual([]);
  });
});

/** Stock's answers on each text, bean-check 3.2.3's lines and count. */
describe("withReopenedAccounts", () => {
  const FILES = (lines: string[]) => ({ "main.bean": lines.join("\n") });
  const placed = (errors: BeancountError[]) =>
    errors.map((error) => [error.line, error.message]);

  it("leaves a ledger that opens no account again as it is", () => {
    const errors = [alreadyOpen(3), inactive("2026-09-15", 5)];
    const directives = [
      open("2026-01-01", COFFEE),
      open("2026-01-02", COFFEE),
      close("2026-06-30", COFFEE),
      coffee("2026-09-15"),
    ];
    expect(withReopenedAccounts(errors, directives, FILES([]))).toEqual(errors);
  });

  it("reads a pad after the second open as active, and one between as not", () => {
    const lines = [
      ...BASE_LINES.slice(0, 10),
      `2026-07-10 pad ${COFFEE} Equity:Opening`,
      "",
      BASE_LINES[10]!,
      "",
      `2026-09-10 pad ${COFFEE} Equity:Opening`,
    ];
    const directives = [
      ...BASE_DIRECTIVES.slice(0, 5),
      pad("2026-07-10", COFFEE),
      open("2026-09-01", COFFEE),
      pad("2026-09-10", COFFEE),
    ];
    const files = FILES(lines);
    const pads = inactivePads(directives, files, "main.bean");
    expect(placed(pads)).toEqual([
      [11, `Invalid reference to inactive account '${COFFEE}'`],
      [15, `Invalid reference to inactive account '${COFFEE}'`],
    ]);
    expect(
      placed(
        withReopenedAccounts([alreadyOpen(13), ...pads], directives, files),
      ),
    ).toEqual([
      [13, OPENED_AGAIN],
      [11, `Invalid reference to inactive account '${COFFEE}'`],
    ]);
  });

  it("reads the account closed again after a later close, naming that close", () => {
    const lines = [
      ...BASE_LINES,
      ...coffeeLines("2026-09-15"),
      "",
      `2026-10-01 close ${COFFEE}`,
      ...coffeeLines("2026-10-15"),
      "",
      `2026-10-20 pad ${COFFEE} Equity:Opening`,
    ];
    const directives = [
      ...BASE_DIRECTIVES,
      coffee("2026-09-15"),
      close("2026-10-01", COFFEE),
      coffee("2026-10-15"),
      pad("2026-10-20", COFFEE),
    ];
    const files = FILES(lines);
    const errors = withReopenedAccounts(
      [
        alreadyOpen(11),
        inactive("2026-09-15", 13),
        engineError("E1003", `Account ${COFFEE} already closed`, 17),
        inactive("2026-10-15", 19),
        padError(23),
      ],
      directives,
      files,
    );
    expect(placed(errors)).toEqual([
      [11, OPENED_AGAIN],
      [17, `Account ${COFFEE} already closed`],
      [
        19,
        `Posting to inactive account ${COFFEE} on 2026-10-15 (closed on 2026-10-01)`,
      ],
      [23, `Invalid reference to inactive account '${COFFEE}'`],
    ]);
    // The pad's advice names the close in force, not the first one.
    const padded = withValidationErrorHints(errors, directives, files).at(-1);
    expect(padded!.hint).toBe(
      `${COFFEE} closed on 2026-10-01. Use an open account or move the close after 2026-10-20.`,
    );
  });

  it("reads a posting on the second open's day as active, and on a later close's day too", () => {
    const lines = [
      ...BASE_LINES,
      ...coffeeLines("2026-09-01"),
      "",
      `2026-10-01 close ${COFFEE}`,
      ...coffeeLines("2026-10-01"),
    ];
    const directives = [
      ...BASE_DIRECTIVES,
      coffee("2026-09-01"),
      close("2026-10-01", COFFEE),
      coffee("2026-10-01"),
    ];
    expect(
      placed(
        withReopenedAccounts(
          [
            alreadyOpen(11),
            inactive("2026-09-01", 13),
            inactive("2026-10-01", 19),
          ],
          directives,
          FILES(lines),
        ),
      ),
    ).toEqual([[11, OPENED_AGAIN]]);
  });

  // Stock sorts a day's opens before its closes, so an open on the close's
  // own day comes first, and the account stays closed after it.
  it("keeps an open on the close's day a plain second open", () => {
    const lines = [
      ...BASE_LINES.slice(0, 10),
      `2026-06-30 open ${COFFEE} USD`,
      ...coffeeLines("2026-09-15"),
    ];
    const directives = [
      ...BASE_DIRECTIVES.slice(0, 5),
      open("2026-06-30", COFFEE),
      coffee("2026-09-15"),
    ];
    const errors = [alreadyOpen(11), inactive("2026-09-15", 13)];
    expect(withReopenedAccounts(errors, directives, FILES(lines))).toEqual(
      errors,
    );
  });

  it("reads a child close_tree closed and the source opens again as active", () => {
    const CHILD = "Expenses:Food:Coffee";
    const lines = [
      'plugin "beancount.plugins.close_tree"',
      "",
      `2026-01-01 open Expenses:Food USD`,
      `2026-01-01 open ${CHILD} USD`,
      "",
      "2026-06-30 close Expenses:Food",
      "",
      `2026-09-01 open ${CHILD} USD`,
    ];
    const directives = [
      open("2026-01-01", "Expenses:Food"),
      open("2026-01-01", CHILD),
      close("2026-06-30", "Expenses:Food"),
      close("2026-06-30", CHILD),
      open("2026-09-01", CHILD),
      {
        ...coffee("2026-09-15"),
        postings: [usd(CHILD, "4.00"), usd("Assets:Cash", "-4.00")],
      },
    ];
    expect(
      placed(
        withReopenedAccounts(
          [
            engineError(
              "E1002",
              `Account ${CHILD} is already open (opened on 2026-01-01)`,
              8,
            ),
            engineError(
              "E1003",
              `Posting to inactive account ${CHILD} on 2026-09-15 (closed on 2026-06-30)`,
              10,
            ),
          ],
          directives,
          FILES(lines),
        ),
      ),
    ).toEqual([
      [8, `Account ${CHILD} is opened again after its close on 2026-06-30`],
    ]);
  });
});

// A pad between an account's first close and a second close named a closed
// account to stock; read from the second, it passed.
describe("inactivePads over two closes", () => {
  it("reads the account closed from the first close", () => {
    const files = {
      "main.bean": [
        `2026-01-01 open ${COFFEE}`,
        `2026-06-30 close ${COFFEE}`,
        `2026-07-10 pad ${COFFEE} Equity:Opening`,
        `2026-10-01 close ${COFFEE}`,
      ].join("\n"),
    };
    expect(
      inactivePads(
        [
          open("2026-01-01", COFFEE),
          close("2026-06-30", COFFEE),
          pad("2026-07-10", COFFEE),
          close("2026-10-01", COFFEE),
        ],
        files,
        "main.bean",
      ).map((error) => [error.line, error.message]),
    ).toEqual([[3, `Invalid reference to inactive account '${COFFEE}'`]]);
  });
});
