import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/343: rustledger sizes a pad from the postings after the padded
 * account's last `open` and from none of an account never opened, and skips
 * a never-opened account in its balance checks, where Beancount reads every
 * posting. A wallet asserted at 30.00 USD read 130.00 USD and the balance
 * passed. The engine is stubbed here with what it reports for the text it is
 * given (WASM-free); the live check is `verify:rustledger`'s
 * `pre-open-pads.ts`.
 */
const given: string[] = [];

const located = (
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
const usd = (account: string, number: number) => ({
  account,
  units: { number: number.toFixed(2), currency: "USD" },
});
const transaction = (
  date: string,
  postings: Extract<DirectiveJson, { type: "transaction" }>["postings"],
  flag = "*",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag,
  narration: flag === "P" ? "(Padding)" : "deposit",
  tags: [],
  links: [],
  postings,
});
const open = (account: string, date: string): DirectiveJson => ({
  type: "open",
  date,
  account,
  currencies: [],
});

/**
 * What the stubbed engine reports for `text`: a 100.00 USD deposit to
 * `Assets:Bank` on 01-02, its opens as written, and a pad sized from the
 * deposit only when the last open is no later; a balance checked with it
 * only when the account is opened at all.
 */
function engine(text: string) {
  const lines = text.split("\n");
  const at = (pattern: RegExp) =>
    lines.findIndex((line) => pattern.test(line)) + 1;
  const opens = [
    ...text.matchAll(/^(\d{4}-\d{2}-\d{2}) open Assets:Bank$/gmu),
  ].map((match) => match[1]!);
  const last = [...opens].sort().at(-1);
  const padded = at(/ pad Assets:Bank /u) > 0;
  const asserted = /balance Assets:Bank (\S+) USD/u.exec(text)?.[1];
  const counted = last !== undefined && last <= "2026-01-02" ? 100 : 0;
  const directives: DirectiveJson[] = [
    open("Equity:Opening", "2026-01-01"),
    transaction("2026-01-02", [
      usd("Assets:Bank", 100),
      usd("Equity:Opening", -100),
    ]),
    ...opens.map((date) => open("Assets:Bank", date)),
    ...(padded
      ? [
          {
            type: "pad",
            date: "2026-01-03",
            account: "Assets:Bank",
            source_account: "Equity:Opening",
          } as DirectiveJson,
        ]
      : []),
    ...(asserted === undefined
      ? []
      : [
          {
            type: "balance",
            date: "2026-01-04",
            account: "Assets:Bank",
            amount: { number: asserted, currency: "USD" },
          } as DirectiveJson,
        ]),
  ];
  const difference = Number(asserted) - counted;
  const padding =
    padded && asserted !== undefined && difference !== 0
      ? [
          transaction(
            "2026-01-03",
            [
              usd("Assets:Bank", difference),
              usd("Equity:Opening", -difference),
            ],
            "P",
          ),
        ]
      : [];
  const balanceLine = at(/ balance Assets:Bank /u);
  const errors: BeancountError[] = [];
  if (last === undefined) {
    errors.push(located("E1001", "Account Assets:Bank was never opened", 2));
  } else if (opens.every((date) => date > "2026-01-02")) {
    errors.push(
      located(
        "E1001",
        `Account Assets:Bank used on 2026-01-02 but not opened until ${opens[0]}`,
        2,
      ),
    );
  } else if (!padded && asserted !== undefined && Number(asserted) !== 100) {
    errors.push(
      located(
        "E2001",
        `Balance failed for Assets:Bank: expected ${asserted} USD, got 100.00 USD`,
        balanceLine,
      ),
    );
  }
  return { directives, padding, errors };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint]!;
        given.push(text);
        const run = engine(text);
        return {
          isValid: () => run.errors.length === 0,
          getErrors: () => run.errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => run.directives,
          expandPads: () => ({
            directives: run.directives,
            padding_transactions: run.padding,
            errors: [],
          }),
          directiveCount: () => run.directives.length,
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
  given.length = 0;
  clearLedgerSnapshotCache();
});

const DEPOSIT = [
  "2026-01-01 open Equity:Opening",
  '2026-01-02 * "deposit"',
  "  Assets:Bank  100.00 USD",
  "  Equity:Opening",
];
const parse = (...lines: string[]) =>
  parseLedgerFilesInProcess(
    { "main.bean": `${lines.join("\n")}\n` },
    "main.bean",
  );
const padded = (directives: readonly DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "transaction" && directive.flag === "P"
      ? [directive.postings[0]!.units?.number]
      : [],
  );
const found = (errors: readonly BeancountError[]) =>
  errors.map((error) => [error.line, error.message]);

describe("a pad or balance over an account used before its open", () => {
  it("pads from every posting, and keeps the inactive-account error", async () => {
    const snapshot = await parse(
      ...DEPOSIT,
      "2026-01-03 open Assets:Bank",
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    );
    expect(padded(snapshot.directives)).toEqual(["-70.00"]);
    expect(found(snapshot.errors)).toEqual([
      [
        2,
        "Account Assets:Bank used on 2026-01-02 but not opened until 2026-01-03",
      ],
    ]);
    // Padded again over the source with the open dated the first day, every
    // other line where it was.
    expect(given).toContain(
      [
        ...DEPOSIT,
        "2026-01-01 open Assets:Bank",
        "2026-01-03 pad Assets:Bank Equity:Opening",
        "2026-01-04 balance Assets:Bank 30.00 USD",
        "",
      ].join("\n"),
    );
  });

  it("checks the balance of an account never opened", async () => {
    const snapshot = await parse(
      ...DEPOSIT,
      "2026-01-04 balance Assets:Bank 30.00 USD",
    );
    expect(found(snapshot.errors)).toEqual([
      [2, "Account Assets:Bank was never opened"],
      [5, "Balance failed for Assets:Bank: expected 30.00 USD, got 100.00 USD"],
    ]);
  });

  it("reads the source as written when every account is open before its use", async () => {
    const lines = [
      "2026-01-01 open Assets:Bank",
      ...DEPOSIT,
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    ];
    const snapshot = await parse(...lines);
    expect(padded(snapshot.directives)).toEqual(["-70.00"]);
    expect(found(snapshot.errors)).toEqual([]);
    expect(new Set(given)).toEqual(new Set([`${lines.join("\n")}\n`]));
  });
});
