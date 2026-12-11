import type { DirectiveJson } from "@rustledger/wasm";
import { filterDirectives } from "@/foundation/rustledger/directive-filter";

/**
 * w21/113: Fava's unanchored search made the account filter `Assets:Cash`
 * also return `Assets:CashApp`, and `Assets:Cas` match at all. REST, GraphQL
 * and MCP journals all filter here.
 */
const txn = (date: string, account: string) =>
  ({
    type: "transaction",
    date,
    flag: "*",
    payee: null,
    narration: account,
    tags: [],
    links: [],
    meta: {},
    postings: [
      { account, units: { number: "1", currency: "USD" }, meta: {} },
      {
        account: "Equity:Opening",
        units: { number: "-1", currency: "USD" },
        meta: {},
      },
    ],
  }) as unknown as DirectiveJson;

const ledger = [
  txn("2026-01-01", "Assets:Cash"),
  txn("2026-01-02", "Assets:CashApp"),
  txn("2026-01-03", "Assets:Cash:Wallet"),
  txn("2026-01-04", "Expenses:Food"),
  txn("2026-01-05", "Expenses:TransportFees"),
  txn("2026-01-06", "Assets:Bank:Checking"),
];
const dates = (account: string) =>
  filterDirectives(ledger, { account }).map((directive) => directive.date);

describe("the journal's account filter", () => {
  it("returns an account and its children, not a longer sibling", () => {
    expect(dates("Assets:Cash")).toEqual(["2026-01-01", "2026-01-03"]);
  });

  it("matches no partial name", () => {
    expect(dates("Assets:Cas")).toEqual([]);
    expect(dates("Bank:Check")).toEqual([]);
    expect(dates("Expenses:Transport")).toEqual([]);
  });

  it("still finds a whole component anywhere, case-insensitively", () => {
    expect(dates("Food")).toEqual(["2026-01-04"]);
    expect(dates("assets:cash")).toEqual(["2026-01-01", "2026-01-03"]);
  });

  it("keeps Fava's search for a value written as a pattern", () => {
    expect(dates("^Assets:Cash")).toEqual([
      "2026-01-01",
      "2026-01-02",
      "2026-01-03",
    ]);
    expect(dates("Food|Checking")).toEqual(["2026-01-04", "2026-01-06"]);
  });

  // w31-routine/279: Fava matches an account with re.IGNORECASE, which reads i, I, ı
  // and İ as one letter. The plain name is compared as the filter's
  // `account:` key compares it, with the same folds.
  it("reads a Turkish ı or İ in a plain name as its plain i", () => {
    const turkish = [
      txn("2026-01-02", "Assets:Banka:İzmir"),
      txn("2026-01-05", "Expenses:Akaryakıt"),
    ];
    const selected = (account: string) =>
      filterDirectives(turkish, { account }).map((entry) => entry.date);
    for (const name of ["Expenses:Akaryakit", "Akaryakit", "AKARYAKIT"]) {
      expect(selected(name)).toEqual(["2026-01-05"]);
    }
    for (const name of ["izmir", "Izmir", "Assets:Banka:Izmir", "İzmir"]) {
      expect(selected(name)).toEqual(["2026-01-02"]);
    }
    // As written, the control; and still no partial name.
    expect(selected("Akaryakıt")).toEqual(["2026-01-05"]);
    expect(selected("Akarya")).toEqual([]);
    // The filter's account: key gives the same answer.
    expect(
      filterDirectives(turkish, { filter: 'account:"izmir"' }).map(
        (entry) => entry.date,
      ),
    ).toEqual(["2026-01-02"]);
  });

  it("reads a full-width plain name as its ordinary form", () => {
    expect(dates("Ｆｏｏｄ")).toEqual(["2026-01-04"]);
  });
});

/**
 * w31-routine/481: a plain name that starts or ends with `:` was wrapped as a
 * whole run of components too, which asked for an empty component next to the
 * colon, so `Assets:Bank:` matched nothing and every read answered empty. A
 * colon at either end is the component boundary on that side, as Fava's
 * search and `bea report -a` read `Assets:Bank:`; the other side stays whole.
 */
describe("an account filter with a colon at either end", () => {
  const books = [
    txn("2026-02-01", "Assets:Bank:Checking"),
    txn("2026-02-02", "Assets:Bank:Savings"),
    txn("2026-02-03", "Assets:Bank"),
    txn("2026-02-04", "Assets:Bank:CheckingOld"),
    txn("2026-02-05", "Assets:FooBank:Main"),
    txn("2026-02-06", "Assets:Cash"),
    txn("2026-02-07", "Assets:CashApp"),
    txn("2026-02-08", "Assets:Cash:Wallet"),
  ];
  const selected = (account: string) =>
    filterDirectives(books, { account }).map((entry) => entry.date);

  it("selects a parent's sub-accounts for a trailing colon", () => {
    expect(selected("Assets:Bank:")).toEqual([
      "2026-02-01",
      "2026-02-02",
      "2026-02-04",
    ]);
    expect(selected("assets:bank:")).toEqual(selected("Assets:Bank:"));
    expect(selected("Assets:Cash:")).toEqual(["2026-02-08"]);
  });

  it("keeps the start of a trailing-colon run whole", () => {
    expect(selected("Bank:")).toEqual([
      "2026-02-01",
      "2026-02-02",
      "2026-02-04",
    ]);
    expect(selected("Cash:")).toEqual(["2026-02-08"]);
  });

  it("selects a component that is not a root for a leading colon", () => {
    expect(selected(":Checking")).toEqual(["2026-02-01"]);
    expect(selected(":Bank")).toEqual([
      "2026-02-01",
      "2026-02-02",
      "2026-02-03",
      "2026-02-04",
    ]);
    expect(selected(":Assets")).toEqual([]);
  });

  it("selects a component with children for a colon at both ends", () => {
    expect(selected(":Bank:")).toEqual([
      "2026-02-01",
      "2026-02-02",
      "2026-02-04",
    ]);
    expect(selected(":Wallet:")).toEqual([]);
  });

  it("leaves whole names as they were", () => {
    expect(selected("Assets:Bank")).toEqual([
      "2026-02-01",
      "2026-02-02",
      "2026-02-03",
      "2026-02-04",
    ]);
    expect(selected("Assets:Cash")).toEqual(["2026-02-06", "2026-02-08"]);
    expect(selected("Bank:Checking")).toEqual(["2026-02-01"]);
    expect(selected("Bank:Check")).toEqual([]);
  });
});
