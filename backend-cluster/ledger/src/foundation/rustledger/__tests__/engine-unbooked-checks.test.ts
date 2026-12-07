import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/195: Beancount books before it pads and checks balances, so a
 * transaction it refuses moves no pad and no balance. rustledger sizes a pad
 * with the refused transaction counted, and checks balances with a sale it
 * booked and the ledger refuses for AVERAGE booking counted, while every
 * balance served leaves both out: the cash read 400 USD beside a passing
 * `balance … 500 USD`. The engine is stubbed here with what it reports for the
 * text it is given (WASM-free); the live check is `verify:rustledger`'s
 * `unbooked-checks.ts`.
 */
const given: string[] = [];

const source = (
  leg: string,
  asserted: string,
  { pad = true, average = false } = {},
) =>
  [
    `2026-01-01 open Assets:Broker${average ? ' "AVERAGE"' : ""}`,
    "2026-01-01 open Assets:Cash",
    "2026-01-01 open Equity:Opening",
    '2026-01-02 * "buy"',
    "  Assets:Broker  5 QAV {10 USD}",
    "  Assets:Cash  -50 USD",
    '2026-01-05 * "sell"',
    "  Assets:Broker  -3 QAV {}",
    `  ${leg}  100 USD`,
    pad ? "2026-01-06 pad Assets:Cash Equity:Opening" : "",
    `2026-01-07 balance Assets:Cash  ${asserted} USD`,
    "",
  ].join("\n");

const located = (
  code: string,
  message: string,
  line: number | null,
): BeancountError => ({
  message,
  code,
  phase: "validate",
  hint: null,
  file: line === null ? null : "main.bean",
  line,
  column: line === null ? null : 1,
  end_line: null,
  end_column: null,
  severity: "error",
});
const REFUSED =
  'Ambiguous lot match for QAV: 2 lots match in Assets:Broker (2026-01-05, "sell")';

const usd = (account: string, number: number) => ({
  account,
  units: { number: String(number), currency: "USD" },
});
const transaction = (
  date: string,
  narration: string,
  postings: Extract<DirectiveJson, { type: "transaction" }>["postings"],
  flag = "*",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag,
  narration,
  tags: [],
  links: [],
  postings,
});

/**
 * What the stubbed engine reports for `text`: an AVERAGE sale it books, any
 * other sale it refuses; a pad sized with the sale counted either way; a
 * balance checked with the sale counted only when booked.
 */
function engine(text: string) {
  const leg = /^ {2}(Assets:Cash\S*|Assets:Bank) {2}100 USD$/mu.exec(text)?.[1];
  const booked = text.includes('"AVERAGE"');
  const padded = text.includes(" pad ");
  const asserted = Number(/balance Assets:Cash {2}(-?\d+) USD/u.exec(text)![1]);
  const open = (account: string, booking?: string): DirectiveJson => ({
    type: "open",
    date: "2026-01-01",
    account,
    currencies: [],
    ...(booking === undefined ? {} : { booking }),
  });
  const lot = (number: string) => ({
    account: "Assets:Broker",
    units: { number, currency: "QAV" },
    cost: {
      number: { kind: "per_unit" as const, value: "10" },
      currency: "USD",
      date: "2026-01-02",
    },
  });
  const directives: DirectiveJson[] = [
    open("Assets:Broker", booked ? "AVERAGE" : undefined),
    open("Assets:Cash"),
    open("Equity:Opening"),
    transaction("2026-01-02", "buy", [lot("5"), usd("Assets:Cash", -50)]),
    ...(leg === undefined
      ? []
      : [transaction("2026-01-05", "sell", [lot("-3"), usd(leg, 100)])]),
    ...(padded
      ? [
          {
            type: "pad",
            date: "2026-01-06",
            account: "Assets:Cash",
            source_account: "Equity:Opening",
          } as DirectiveJson,
        ]
      : []),
    {
      type: "balance",
      date: "2026-01-07",
      account: "Assets:Cash",
      amount: { number: String(asserted), currency: "USD" },
    },
  ];
  const sold = leg === "Assets:Cash" ? 100 : 0;
  const difference = asserted - (-50 + sold);
  const checked = -50 + (booked ? sold : 0);
  const padding =
    padded && difference !== 0
      ? [
          transaction(
            "2026-01-06",
            "(Padding)",
            [
              usd("Assets:Cash", difference),
              usd("Equity:Opening", -difference),
            ],
            "P",
          ),
        ]
      : [];
  const errors = [
    ...(leg !== undefined && !booked
      ? [{ ...located("BOOK", REFUSED, null), phase: "book" }]
      : []),
    ...(padded && difference === 0
      ? [located("E2003", "Unused Pad entry", 10)]
      : []),
    ...(!padded && asserted !== checked
      ? [
          located(
            "E2001",
            `Balance failed for Assets:Cash: expected ${asserted} USD, got ${checked} USD`,
            11,
          ),
        ]
      : []),
  ];
  return { directives, padding, errors };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint];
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
import { isUnbookedDirective } from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  given.length = 0;
  clearLedgerSnapshotCache();
});

const parse = (text: string) =>
  parseLedgerFilesInProcess({ "main.bean": text }, "main.bean");
const padded = (directives: readonly DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "transaction" && directive.flag === "P"
      ? [directive.postings[0].units?.number]
      : [],
  );
const found = (errors: readonly BeancountError[]) =>
  errors.map((error) => [error.line, error.message]);
const withoutSale = (ran: string) => !ran.includes("-3 QAV");

describe("a transaction that failed to book", () => {
  it("is left out of the pad it posts under, and stays listed and unbooked", async () => {
    const text = source("Assets:Cash", "500");
    const snapshot = await parse(text);
    expect(padded(snapshot.directives)).toEqual(["550"]);
    expect(found(snapshot.errors)).toEqual([[7, REFUSED]]);
    const sale = snapshot.directives.find(
      (directive) =>
        directive.type === "transaction" && directive.narration === "sell",
    )!;
    expect(isUnbookedDirective(sale)).toBe(true);
    // Checked again over the source without the sale, every other line
    // where it was.
    const rechecked = given.filter(withoutSale);
    expect(rechecked).toHaveLength(1);
    expect(rechecked[0]!.split("\n")).toEqual(
      text
        .split("\n")
        .map((line, index) => (index >= 6 && index <= 8 ? "" : line)),
    );
  });

  it("leaves a pad used when it only closed the engine's gap, and unused when it only opened one", async () => {
    const closed = await parse(source("Assets:Cash", "50"));
    expect(padded(closed.directives)).toEqual(["100"]);
    expect(found(closed.errors)).toEqual([[7, REFUSED]]);

    clearLedgerSnapshotCache();
    const opened = await parse(source("Assets:Cash", "-50"));
    expect(padded(opened.directives)).toEqual([]);
    expect(found(opened.errors)).toEqual([
      [7, REFUSED],
      [10, "Unused Pad entry"],
    ]);
  });

  it("is left out of a balance when it is a sale refused for AVERAGE booking", async () => {
    const passing = await parse(
      source("Assets:Cash", "-50", { pad: false, average: true }),
    );
    expect(found(passing.errors)).toEqual([
      [7, "AVERAGE method is not supported"],
    ]);

    clearLedgerSnapshotCache();
    const failing = await parse(
      source("Assets:Cash", "50", { pad: false, average: true }),
    );
    expect(found(failing.errors)).toEqual([
      [7, "AVERAGE method is not supported"],
      [11, "Balance failed for Assets:Cash: expected 50 USD, got -50 USD"],
    ]);
  });

  it("runs the engine once more only when a pad or a checked balance counted it", async () => {
    const elsewhere = await parse(source("Assets:Bank", "500"));
    expect(padded(elsewhere.directives)).toEqual(["550"]);
    // The engine's own failure is already left out of its balance checks.
    clearLedgerSnapshotCache();
    await parse(source("Assets:Cash", "-50", { pad: false }));
    expect(given.some(withoutSale)).toBe(false);
  });
});
