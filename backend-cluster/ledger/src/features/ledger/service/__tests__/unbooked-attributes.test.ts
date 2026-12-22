import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/215: Fava's autocomplete reads (`payee_transaction`,
 * `narration_transaction`, `payee_accounts` and the payee, narration,
 * currency, tag, link and year lists) walk the entries stock keeps. Stock
 * leaves out a transaction it cannot categorize, here a lunch with two
 * postings that have no amount, and keeps a sale that matches no lot with no
 * postings. The ledger kept both whole in its stream, so the refused lunch
 * became the payee's template, ranked its accounts first, and listed its tag
 * and year. The engine is stubbed with what it returns for SOURCE (WASM-free);
 * every expected list is Fava 1.31's on the same file.
 */
const SOURCE = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Card",
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Expenses:Dining",
  "",
  '2026-01-05 * "Acme" "Lunch" #work',
  "  Expenses:Food  10 EUR",
  "  Assets:Cash",
  "",
  '2026-01-06 * "Broker Co" "Buy"',
  "  Assets:Broker  5 QAX {10 USD}",
  "  Assets:Cash  -50 USD",
  "",
  '2026-02-03 * "Broker Co" "Sell ghost" ^ghost',
  "  Assets:Broker  -5 QAX {99 USD}",
  "  Assets:Card  495 USD",
  "",
  '2027-02-01 * "Acme" "Lunch" #oops',
  "  Expenses:Dining",
  "  Assets:Card",
].join("\n");

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const units = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});
const transaction = (
  date: string,
  payee: string,
  narration: string,
  postings: Posting[],
  fields: Partial<Transaction> = {},
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  payee,
  narration,
  tags: [],
  links: [],
  postings,
  ...fields,
});
const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
  ...(booking === undefined ? {} : { booking }),
});
const engineError = (
  message: string,
  code = "BOOK",
  line: number | null = null,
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

/**
 * What the engine returns for `text`: each transaction whose header is there,
 * new objects each run, and its errors for the sale and the second lunch.
 */
function booked(text: string): {
  directives: DirectiveJson[];
  errors: BeancountError[];
} {
  const has = (header: string) => text.includes(header);
  const directives: DirectiveJson[] = [
    open("Assets:Cash"),
    open("Assets:Card"),
    open("Assets:Broker", "FIFO"),
    open("Expenses:Food"),
    open("Expenses:Dining"),
    transaction(
      "2026-01-05",
      "Acme",
      "Lunch",
      [units("Expenses:Food", "10", "EUR"), units("Assets:Cash", "-10", "EUR")],
      { tags: ["work"] },
    ),
    transaction("2026-01-06", "Broker Co", "Buy", [
      {
        ...units("Assets:Broker", "5", "QAX"),
        cost: {
          number: { kind: "per_unit", value: "10" },
          currency: "USD",
          date: "2026-01-06",
        },
      },
      units("Assets:Cash", "-50", "USD"),
    ]),
  ];
  const errors: BeancountError[] = [];
  if (has('"Sell ghost"')) {
    directives.push(
      transaction(
        "2026-02-03",
        "Broker Co",
        "Sell ghost",
        [
          {
            ...units("Assets:Broker", "-5", "QAX"),
            cost: {
              number: { kind: "per_unit", value: "99" },
              currency: "USD",
            },
          },
          units("Assets:Card", "495", "USD"),
        ],
        { links: ["ghost"] },
      ),
    );
    errors.push(
      engineError(
        'No matching lot for QAX in Assets:Broker (2026-02-03, "Sell ghost")',
      ),
    );
  }
  if (has('2027-02-01 * "Acme"')) {
    directives.push(
      transaction(
        "2027-02-01",
        "Acme",
        "Lunch",
        [{ account: "Expenses:Dining" }, { account: "Assets:Card" }],
        { tags: ["oops"] },
      ),
    );
    errors.push(
      engineError(
        "Transaction has 2 postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in",
        "E3002",
        19,
      ),
      engineError(
        'interpolation failed: cannot infer currency for posting to account Expenses:Dining (2027-02-01, "Lunch")',
      ),
    );
  }
  return { directives, errors };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const { directives, errors } = booked(files[entryPoint] ?? "");
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => directives,
          expandPads: () => ({
            directives,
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

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  clearLedgerSnapshotCache,
  isUncategorizedDirective,
  isUnbookedDirective,
  parseLedgerFiles,
} from "@/foundation/rustledger";
import { LedgerDataService } from "../ledger-data-service";

const params = { ledgerId: "synthetic/qa", userId: "synthetic-user" };

function service() {
  return new LedgerDataService(
    { getPublicApiClient: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
  );
}

beforeEach(() => {
  clearLedgerSnapshotCache();
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": SOURCE },
    entryPoint: "main.bean",
    sourceFiles: ["main.bean"],
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
});

/** A posting with no price and no cost. */
const none = { price: null, priceCurrency: null, cost: null };
const lunch = {
  date: "2026-01-05",
  payee: "Acme",
  narration: "Lunch",
  tags: ["work"],
  links: [],
  postings: [
    { account: "Expenses:Food", amount: "10", commodity: "EUR", ...none },
    { account: "Assets:Cash", amount: "-10", commodity: "EUR", ...none },
  ],
};

describe("a transaction the ledger did not book, in Fava's autocomplete reads", () => {
  it("is marked: the second lunch as one stock never enters, the sale as one it keeps with no postings", async () => {
    const snapshot = await parseLedgerFiles(
      { "main.bean": SOURCE },
      "main.bean",
    );
    const named = (keep: (directive: DirectiveJson) => boolean) =>
      snapshot.directives
        .filter(keep)
        .map(
          (directive) =>
            `${directive.date} ${(directive as Transaction).narration}`,
        );
    expect(named(isUnbookedDirective)).toEqual([
      "2026-02-03 Sell ghost",
      "2027-02-01 Lunch",
    ]);
    expect(named(isUncategorizedDirective)).toEqual(["2027-02-01 Lunch"]);
  });

  it("is never a payee's or a narration's template: the last booked one is", async () => {
    await expect(
      service().getPayeeTransactions({ ...params, payee: "Acme" }),
    ).resolves.toEqual(lunch);
    await expect(
      service().getNarrationTransactions({ ...params, narration: "Lunch" }),
    ).resolves.toEqual(lunch);
    // Fava returns the sale stock kept, with no postings. An empty template
    // helps no one, so the ledger returns the last booked one, or nothing.
    await expect(
      service().getPayeeTransactions({ ...params, payee: "Broker Co" }),
    ).resolves.toEqual({
      date: "2026-01-06",
      payee: "Broker Co",
      narration: "Buy",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          amount: "5",
          commodity: "QAX",
          price: null,
          priceCurrency: null,
          cost: {
            number: "10",
            currency: "USD",
            date: "2026-01-06",
            label: null,
          },
        },
        { account: "Assets:Cash", amount: "-50", commodity: "USD", ...none },
      ],
    });
    await expect(
      service().getNarrationTransactions({
        ...params,
        narration: "Sell ghost",
      }),
    ).resolves.toBeNull();
  });

  it("ranks none of its accounts for its payee", async () => {
    await expect(
      service().getPayeeAccounts({ ...params, payee: "Acme" }),
    ).resolves.toEqual([
      "Assets:Cash",
      "Expenses:Food",
      "Assets:Broker",
      "Assets:Card",
      "Expenses:Dining",
    ]);
    await expect(
      service().getPayeeAccounts({ ...params, payee: "Broker Co" }),
    ).resolves.toEqual([
      "Assets:Cash",
      "Assets:Broker",
      "Expenses:Food",
      "Assets:Card",
      "Expenses:Dining",
    ]);
  });

  it("gives the lists what stock keeps of it: the sale's payee, narration, link and year, nothing of the lunch", async () => {
    const svc = service();
    await expect(svc.getPayees(params)).resolves.toEqual(["Broker Co", "Acme"]);
    await expect(svc.getNarrations(params)).resolves.toEqual([
      "Sell ghost",
      "Buy",
      "Lunch",
    ]);
    await expect(svc.getCurrencies(params)).resolves.toEqual([
      "USD",
      "EUR",
      "QAX",
    ]);
    await expect(svc.getTags(params)).resolves.toEqual(["work"]);
    await expect(svc.getLinks(params)).resolves.toEqual(["ghost"]);
    await expect(svc.getYears(params)).resolves.toEqual(["2026"]);
  });
});
