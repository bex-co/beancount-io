import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/216: stock allows one posting with no amount per transaction, whatever
 * its currencies, and refuses the whole transaction for a second one with a
 * single error ("You may not have more than one auto-posting per currency").
 * The engine reports `E3002` instead; it books a hotel in EUR and a taxi in
 * USD with both card legs left blank against each currency's residual, and
 * for a lunch in one currency it adds a `BOOK` error for the same mistake.
 * The engine is stubbed with what it returns for each (WASM-free); the live
 * check is `scripts/auto-postings.ts` in `verify:rustledger`.
 */
const queried: string[] = [];

const TRIP = [
  "2026-08-01 open Expenses:Hotel",
  "2026-08-01 open Expenses:Taxi",
  "2026-08-01 open Liabilities:CardEur",
  "2026-08-01 open Liabilities:CardUsd",
  "",
  '2026-08-24 * "trip" "hotel and taxi"',
  "  Expenses:Hotel       100.00 EUR",
  "  Expenses:Taxi         20.00 USD",
  "  Liabilities:CardEur",
  "  Liabilities:CardUsd",
  "",
  '2026-08-25 * "fare"',
  "  Expenses:Taxi  5.00 USD",
  "  Liabilities:CardUsd",
].join("\n");

const LUNCH = [
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Cash",
  "",
  '2026-01-05 * "lunch"',
  "  Expenses:Food   10 USD",
  "  Assets:Bank",
  "  Assets:Cash",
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
const engineError = (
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
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});
const missingAmounts = (line: number) =>
  engineError(
    "E3002",
    "Transaction has 2 postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in",
    line,
  );

/** What the engine books for `text`, and the errors it reports. */
function booked(text: string): {
  directives: DirectiveJson[];
  errors: BeancountError[];
} {
  const directives: DirectiveJson[] = [];
  const errors: BeancountError[] = [];
  if (text.includes("Expenses:Hotel")) {
    directives.push(
      ...[
        "Expenses:Hotel",
        "Expenses:Taxi",
        "Liabilities:CardEur",
        "Liabilities:CardUsd",
      ].map((account) => open("2026-08-01", account)),
    );
    if (text.includes('"hotel and taxi"')) {
      // Each blank card leg takes one currency's residual.
      directives.push(
        transaction("2026-08-24", "hotel and taxi", [
          amount("Expenses:Hotel", "100.00", "EUR"),
          amount("Expenses:Taxi", "20.00", "USD"),
          amount("Liabilities:CardEur", "-100.00", "EUR"),
          amount("Liabilities:CardUsd", "-20.00", "USD"),
        ]),
      );
      errors.push(missingAmounts(6));
    }
    directives.push(
      transaction("2026-08-25", "fare", [
        amount("Expenses:Taxi", "5.00", "USD"),
        amount("Liabilities:CardUsd", "-5.00", "USD"),
      ]),
    );
  }
  if (text.includes('"lunch"')) {
    directives.push(
      ...["Expenses:Food", "Assets:Bank", "Assets:Cash"].map((account) =>
        open("2026-01-01", account),
      ),
      transaction("2026-01-05", "lunch", [
        amount("Expenses:Food", "10", "USD"),
        { account: "Assets:Bank" },
        { account: "Assets:Cash" },
      ]),
    );
    errors.push(
      missingAmounts(5),
      engineError(
        "BOOK",
        'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2026-01-05, "lunch")',
        null,
      ),
    );
  }
  return { directives, errors };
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

const narrations = (directives: readonly DirectiveJson[]) =>
  directives.map(
    (directive) => (directive as { narration?: string }).narration,
  );

describe("a transaction with two postings that have no amount", () => {
  it("in two currencies is refused whole, with stock's one error on its last blank posting", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": TRIP },
      "main.bean",
    );
    expect(
      snapshot.errors.map((error) => [error.line, error.code, error.message]),
    ).toEqual([
      [10, "BOOK", "You may not have more than one auto-posting per currency"],
    ]);
    expect(snapshot.valid).toBe(false);
    // No balance counts it, and Fava's lists leave it out (w31-routine/215).
    expect(narrations(snapshot.directives.filter(isUnbookedDirective))).toEqual(
      ["hotel and taxi"],
    );
    expect(
      narrations(snapshot.directives.filter(isUncategorizedDirective)),
    ).toEqual(["hotel and taxi"]);
    expect(snapshot.unbooked?.filter(Boolean)).toHaveLength(1);
  });

  it("in two currencies is not in the source a BQL query runs over", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": TRIP },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0]!;
    expect(ran).not.toContain('"hotel and taxi"');
    expect(ran).not.toContain("Expenses:Hotel ");
    expect(ran).toContain('"fare"');
    expect(ran.split("\n")).toHaveLength(TRIP.split("\n").length);
  });

  it("in one currency lists stock's one error instead of the engine's two", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": LUNCH },
      "main.bean",
    );
    expect(
      snapshot.errors.map((error) => [error.line, error.code, error.message]),
    ).toEqual([
      [8, "BOOK", "You may not have more than one auto-posting per currency"],
    ]);
    expect(narrations(snapshot.directives.filter(isUnbookedDirective))).toEqual(
      ["lunch"],
    );
    expect(
      narrations(snapshot.directives.filter(isUncategorizedDirective)),
    ).toEqual(["lunch"]);
  });
});
