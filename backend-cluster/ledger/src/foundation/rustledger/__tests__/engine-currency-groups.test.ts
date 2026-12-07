import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/201: a FIFO sale larger than the lots, with a 3 EUR fee on the same
 * transaction. Beancount refuses the sale's USD group alone and books the EUR
 * legs, so `balance Assets:Eur -3 EUR` passes. The engine refused the whole
 * transaction: the fee was in no balance and the assertion failed. The ledger
 * now books the source again with the sale's group commented out. The engine
 * is stubbed with what it reports for the text it is given (WASM-free); the
 * live check is `verify:rustledger`'s `scripts/currency-groups.ts`.
 */
const booked: string[] = [];
const queried: string[] = [];

const SOURCE = [
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Assets:Usd",
  "2026-01-01 open Assets:Eur",
  "2026-01-01 open Income:Gains",
  "2026-01-01 open Expenses:Fees",
  "",
  '2026-01-02 * "buy"',
  "  Assets:Broker  5 QAX {10 USD}",
  "  Assets:Usd  -50 USD",
  "",
  '2026-01-03 * "sale"',
  "  Assets:Broker  -20 QAX {}",
  "  Assets:Usd  240 USD",
  "  Income:Gains",
  "  Expenses:Fees  3 EUR",
  "  Assets:Eur  -3 EUR",
  "",
  "2026-01-04 balance Assets:Eur  -3 EUR",
  "",
].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const leg = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});
const transaction = (narration: string, date: string, postings: Posting[]) =>
  ({
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings,
  }) as DirectiveJson;
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});
const error = (
  message: string,
  code: string,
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

const SHORT =
  'Not enough units in Assets:Broker: requested 20, available 5; not enough to reduce (2026-01-03, "sale")';

/**
 * What the stubbed engine books: with the sale written, it refuses the whole
 * transaction and counts none of it in the EUR balance; with the sale's
 * lines commented out, it books the EUR legs.
 */
function engine(text: string) {
  const whole = text.includes("-20 QAX");
  const directives: DirectiveJson[] = [
    open("Assets:Broker"),
    open("Assets:Usd"),
    open("Assets:Eur"),
    open("Income:Gains"),
    open("Expenses:Fees"),
    transaction("buy", "2026-01-02", [
      {
        ...leg("Assets:Broker", "5", "QAX"),
        cost: {
          number: { kind: "per_unit", value: "10" },
          currency: "USD",
          date: "2026-01-02",
        },
      },
      leg("Assets:Usd", "-50", "USD"),
    ]),
    transaction(
      "sale",
      "2026-01-03",
      whole
        ? [
            {
              account: "Assets:Broker",
              units: { number: "-20", currency: "QAX" },
            },
            leg("Assets:Usd", "240", "USD"),
            { account: "Income:Gains" },
            leg("Expenses:Fees", "3", "EUR"),
            leg("Assets:Eur", "-3", "EUR"),
          ]
        : [leg("Expenses:Fees", "3", "EUR"), leg("Assets:Eur", "-3", "EUR")],
    ),
    {
      type: "balance",
      date: "2026-01-04",
      account: "Assets:Eur",
      amount: { number: "-3", currency: "EUR" },
    } as DirectiveJson,
  ];
  const errors = whole
    ? [
        error(SHORT, "BOOK", null),
        error(
          "Balance failed for Assets:Eur: expected -3 EUR, got 0 EUR",
          "E2001",
          18,
        ),
      ]
    : [];
  return { directives, errors };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint]!;
        booked.push(text);
        const run = engine(text);
        return {
          isValid: () => run.errors.length === 0,
          getErrors: () => run.errors,
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: () => run.directives,
          expandPads: () => ({
            directives: run.directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => run.directives.length,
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
import { isUnbookedDirective } from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  booked.length = 0;
  queried.length = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

const COMMENTED = SOURCE.replace(
  "  Assets:Broker  -20 QAX {}\n  Assets:Usd  240 USD\n",
  "  ;\n  ;\n",
);

describe("a sale that fails in one currency group", () => {
  it("keeps its other groups booked, as stock does", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    const sale = snapshot.directives.find(
      (directive) =>
        directive.type === "transaction" && directive.narration === "sale",
    ) as Extract<DirectiveJson, { type: "transaction" }>;
    expect(sale.postings.map(({ account }) => account)).toEqual([
      "Expenses:Fees",
      "Assets:Eur",
    ]);
    // Booked: the balances count its EUR legs.
    expect(isUnbookedDirective(sale)).toBe(false);
    expect(snapshot.unbooked).toBeUndefined();
    // Booked a second time with the sale's USD group commented out.
    expect(booked).toContain(COMMENTED);
  });

  it("reports the sale's error alone, on the transaction", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(
      snapshot.errors.map(({ code, line, message }) => [code, line, message]),
    ).toEqual([["BOOK", 11, SHORT]]);
    expect(snapshot.valid).toBe(false);
  });

  it("is read by BQL with the sale's group commented out", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toEqual([COMMENTED]);
  });
});
