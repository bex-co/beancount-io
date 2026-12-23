import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/217: stock puts a posting with a currency and no number
 * (`Assets:Bank  USD`) in that currency's group, where the blank posting
 * joins it, and fills one number per group. With two left out it reports
 * `Too many missing numbers for currency group 'USD'` on the first and books
 * none of that group's postings; the transaction keeps its other groups. The
 * engine reports `E3002` instead and books the bank leg against the
 * residual, so every balance counted it. w31-routine/220: a price with no number on
 * a posting at cost is a number left out too; the engine books it with no
 * price and reports nothing, and the ledger's own error for it gives way to
 * stock's. The engine is stubbed with what it returns for each text
 * (WASM-free); the live check is `scripts/auto-postings.ts` in
 * `verify:rustledger`.
 */
const queried: string[] = [];

const LUNCH = [
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Cash",
  "",
  '2026-01-05 * "lunch"',
  "  Expenses:Food   10 USD",
  "  Assets:Bank  USD",
  "  Assets:Cash",
].join("\n");

const TRIP = [
  "2026-08-01 open Expenses:Hotel",
  "2026-08-01 open Expenses:Taxi",
  "2026-08-01 open Assets:Bank",
  "2026-08-01 open Liabilities:Card",
  "",
  '2026-08-24 * "trip"',
  "  Expenses:Hotel  100.00 EUR",
  "  Expenses:Taxi  20.00 USD",
  "  Assets:Bank  USD",
  "  Liabilities:Card",
].join("\n");

/** A buy whose price leaves its number out, beside a blank leg (w31-routine/220). */
const PRICED_BUY = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Bank",
  "",
  '2026-01-05 * "buy"',
  "  Assets:Inv  10 QAV {5.00 USD} @ USD",
  "  Assets:Bank",
].join("\n");

/** The same buy with a EUR fee, which the blank leg fills in stock. */
const PRICED_FEE = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Eur",
  "2026-01-01 open Expenses:Fee",
  "",
  '2026-01-05 * "fee"',
  "  Assets:Inv  10 QAV {5.00 USD} @ USD",
  "  Assets:Bank",
  "  Assets:Eur  -3.00 EUR",
  "  Expenses:Fee  3.00 EUR",
].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const amount = (account: string, number: string, currency: string) =>
  ({ account, units: { number, currency } }) as Posting;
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
const missingAmounts = (line: number): BeancountError => ({
  message:
    "Transaction has 2 postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in",
  code: "E3002",
  phase: "validate",
  hint: null,
  file: "main.bean",
  line,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});

/** What the engine books for `text`, and the errors it reports. */
function booked(text: string): {
  directives: DirectiveJson[];
  errors: BeancountError[];
} {
  // The engine books a price left out at cost with none, and no error.
  const bought = {
    ...amount("Assets:Inv", "10", "QAV"),
    cost: {
      number: { kind: "per_unit", value: "5.00" },
      currency: "USD",
      date: "2026-01-05",
    },
  } as Posting;
  if (text.includes('"buy"')) {
    return {
      directives: [
        open("2026-01-01", "Assets:Inv"),
        open("2026-01-01", "Assets:Bank"),
        transaction("2026-01-05", "buy", [
          bought,
          amount("Assets:Bank", "-50.00", "USD"),
        ]),
      ],
      errors: [],
    };
  }
  if (text.includes('"fee"')) {
    const fee = [
      amount("Assets:Eur", "-3.00", "EUR"),
      amount("Expenses:Fee", "3.00", "EUR"),
    ];
    return {
      directives: [
        ...["Assets:Inv", "Assets:Bank", "Assets:Eur", "Expenses:Fee"].map(
          (account) => open("2026-01-01", account),
        ),
        // The USD group commented out, the blank leg fills nothing.
        transaction(
          "2026-01-05",
          "fee",
          text.includes("Assets:Inv  10 QAV")
            ? [bought, amount("Assets:Bank", "-50.00", "USD"), ...fee]
            : fee,
        ),
      ],
      errors: [],
    };
  }
  if (text.includes("  Expenses:Food   10 USD")) {
    return {
      directives: [
        ...["Expenses:Food", "Assets:Bank", "Assets:Cash"].map((account) =>
          open("2026-01-01", account),
        ),
        // The bank leg takes the residual; the cash leg is dropped.
        transaction("2026-01-05", "lunch", [
          amount("Expenses:Food", "10", "USD"),
          amount("Assets:Bank", "-10", "USD"),
        ]),
      ],
      errors: [missingAmounts(5)],
    };
  }
  const opens = [
    "Expenses:Hotel",
    "Expenses:Taxi",
    "Assets:Bank",
    "Liabilities:Card",
  ].map((account) => open("2026-08-01", account));
  if (text.includes("Expenses:Taxi  20.00 USD")) {
    return {
      directives: [
        ...opens,
        transaction("2026-08-24", "trip", [
          amount("Expenses:Hotel", "100.00", "EUR"),
          amount("Expenses:Taxi", "20.00", "USD"),
          amount("Assets:Bank", "-20.00", "USD"),
          amount("Liabilities:Card", "-100.00", "EUR"),
        ]),
      ],
      errors: [missingAmounts(6)],
    };
  }
  // The USD group commented out: the card takes the EUR residual.
  return {
    directives: [
      ...opens,
      transaction("2026-08-24", "trip", [
        amount("Expenses:Hotel", "100.00", "EUR"),
        amount("Liabilities:Card", "-100.00", "EUR"),
      ]),
    ],
    errors: [],
  };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint] ?? "";
        const { directives, errors } = booked(text);
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors.map((error) => ({ ...error })),
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => booked(text).directives,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          query: () => {
            queried.push(text);
            return { columns: ["value"], rows: [["1"]], errors: [] };
          },
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";
import {
  isUncategorizedDirective,
  isUnbookedDirective,
} from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  queried.length = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

const errorsOf = (errors: readonly BeancountError[]) =>
  errors.map((error) => [error.line, error.code, error.message]);

describe("a posting with a currency and no number beside a blank one", () => {
  it("in one currency books none of the transaction, with stock's one error, and keeps its entry", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": LUNCH },
      "main.bean",
    );
    expect(errorsOf(snapshot.errors)).toEqual([
      [7, "BOOK", "Too many missing numbers for currency group 'USD'"],
    ]);
    const lunch = snapshot.directives.filter(
      (directive) => directive.type === "transaction",
    );
    expect(lunch.map(isUnbookedDirective)).toEqual([true]);
    // Stock keeps the entry, empty: Fava's lists still read its narration.
    expect(lunch.map(isUncategorizedDirective)).toEqual([false]);
  });

  it("in one currency leaves only its entry, as stock does, in the source a BQL query runs over", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": LUNCH },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    // Its header line without its postings, every line where it was (w6/m14).
    expect(queried[0]!.split("\n").slice(4)).toEqual([
      '2026-01-05 * "lunch"',
      "",
      "",
      "",
    ]);
    expect(queried[0]!.split("\n")).toHaveLength(LUNCH.split("\n").length);
  });

  it("in two currencies keeps the other group booked, with stock's error on the bank leg", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": TRIP },
      "main.bean",
    );
    expect(errorsOf(snapshot.errors)).toEqual([
      [9, "BOOK", "Too many missing numbers for currency group 'USD'"],
    ]);
    const [trip] = snapshot.directives.filter(
      (directive) => directive.type === "transaction",
    );
    expect(isUnbookedDirective(trip!)).toBe(false);
    expect(
      trip!.type === "transaction" &&
        trip!.postings.map((posting) => posting.account),
    ).toEqual(["Expenses:Hotel", "Liabilities:Card"]);
  });

  it("in two currencies leaves the failed group out of the source a BQL query runs over", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": TRIP },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    // Each line commented out reads one column past the posting above it,
    // where the engine reads no end to that posting's metadata (w31-routine/348).
    expect(queried[0]!.split("\n").slice(5)).toEqual([
      '2026-08-24 * "trip"',
      "  Expenses:Hotel  100.00 EUR",
      "   ;",
      "   ;",
      "  Liabilities:Card",
    ]);
  });
});

describe("a price with no number at a cost beside a blank leg (w31-routine/220)", () => {
  it("books none of the buy, with stock's one error in place of the ledger's", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": PRICED_BUY },
      "main.bean",
    );
    expect(errorsOf(snapshot.errors)).toEqual([
      [5, "BOOK", "Too many missing numbers for currency group 'USD'"],
    ]);
    const buy = snapshot.directives.filter(
      (directive) => directive.type === "transaction",
    );
    expect(buy.map(isUnbookedDirective)).toEqual([true]);
    expect(buy.map(isUncategorizedDirective)).toEqual([false]);
  });

  it("leaves only the buy's entry, as stock does, in the source a BQL query runs over", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": PRICED_BUY },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]!.split("\n").slice(3)).toEqual([
      '2026-01-05 * "buy"',
      "",
      "",
    ]);
  });

  it("keeps a EUR fee booked, the failed group's posting commented out", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": PRICED_FEE },
      "main.bean",
    );
    expect(errorsOf(snapshot.errors)).toEqual([
      [7, "BOOK", "Too many missing numbers for currency group 'USD'"],
    ]);
    const [fee] = snapshot.directives.filter(
      (directive) => directive.type === "transaction",
    );
    expect(isUnbookedDirective(fee!)).toBe(false);
    expect(
      fee!.type === "transaction" &&
        fee!.postings.map((posting) => posting.account),
    ).toEqual(["Assets:Eur", "Expenses:Fee"]);
  });
});
