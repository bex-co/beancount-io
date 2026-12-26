import type { DirectiveJson } from "@rustledger/wasm";
import {
  runLegacyJournal,
  serialiseV1Directive,
} from "@/features/ledger/service/ledger-legacy-journal";
import { BadUserInputError } from "@/shared/errors";

const tx = (
  date: string,
  narration: string,
  amount: string,
  payee = "P",
): DirectiveJson =>
  ({
    type: "transaction",
    date,
    flag: "*",
    payee,
    narration,
    tags: [],
    links: [],
    meta: {},
    postings: [
      {
        account: "Expenses:Food",
        units: { number: amount, currency: "USD" },
      },
      {
        account: "Assets:Cash",
        units: { number: `-${amount}`, currency: "USD" },
      },
    ],
  }) as unknown as DirectiveJson;

const noLocations = new Map<string, { filename: string; lineno: number }>();
const idsOf = (ds: DirectiveJson[]) =>
  new Map(ds.map((d, i) => [d, `id-${i}`]));

describe("serialiseV1Directive", () => {
  it("folds tags/links into narration and renders position strings", () => {
    const directive = {
      ...tx("2024-01-01", "lunch", "10"),
      tags: ["trip"],
      links: ["l1"],
    } as unknown as DirectiveJson;
    const out = serialiseV1Directive(directive);
    expect(out.type).toBe("Transaction");
    expect(out.narration).toBe("lunch #trip ^l1");
    expect((out.postings as Array<{ amount: string }>)[0].amount).toBe(
      "10 USD",
    );
  });

  it("renders a total cost at its exact decimal per-unit value, like the journal", () => {
    const directive = {
      ...tx("2024-01-01", "total cost", "10"),
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "10", currency: "HOOL" },
          cost: {
            number: { kind: "total", value: "1000.00" },
            currency: "USD",
          },
        },
      ],
    } as unknown as DirectiveJson;
    const out = serialiseV1Directive(directive);
    expect((out.postings as Array<{ amount: string }>)[0].amount).toBe(
      "10 HOOL {100.00 USD}",
    );
  });

  it("renders Event with description only (type overwritten, Python parity)", () => {
    const out = serialiseV1Directive({
      type: "event",
      date: "2024-01-01",
      name: "location",
      value: "Paris",
      meta: {},
    } as unknown as DirectiveJson);
    expect(out.type).toBe("Event");
    expect(out.description).toBe("Paris");
    expect(out).not.toHaveProperty("name");
  });
});

describe("runLegacyJournal", () => {
  const ds = [
    tx("2024-01-01", "a", "10"),
    tx("2024-02-01", "b", "30"),
    tx("2024-03-01", "c", "20"),
  ];

  it("sorts desc by date by default and honours first/last", () => {
    const out = runLegacyJournal(ds, { first: 2 }, idsOf(ds), noLocations);
    expect(out.map((e) => e.narration)).toEqual(["c", "b"]);
    const lastTwo = runLegacyJournal(ds, { last: 2 }, idsOf(ds), noLocations);
    expect(lastTwo.map((e) => e.narration)).toEqual(["b", "a"]);
  });

  // `last` is a count of entries to fetch from the end (the GraphQL
  // `JournalEntriesArgs.last` description), so 0 fetches none — not all
  // of them, which `slice(-0)` returned. A count below zero fetches none
  // either, rather than dropping entries from the other end.
  it("honours a zero or negative first/last as fetching nothing", () => {
    expect(runLegacyJournal(ds, { last: 0 }, idsOf(ds), noLocations)).toEqual(
      [],
    );
    expect(runLegacyJournal(ds, { first: 0 }, idsOf(ds), noLocations)).toEqual(
      [],
    );
    expect(
      runLegacyJournal(ds, { first: 2, last: 0 }, idsOf(ds), noLocations),
    ).toEqual([]);
    expect(
      runLegacyJournal(ds, { first: 0, last: 2 }, idsOf(ds), noLocations),
    ).toEqual([]);
    expect(runLegacyJournal(ds, { last: -1 }, idsOf(ds), noLocations)).toEqual(
      [],
    );
    expect(runLegacyJournal(ds, { first: -1 }, idsOf(ds), noLocations)).toEqual(
      [],
    );
  });

  it("sorts by amount ascending", () => {
    const out = runLegacyJournal(
      ds,
      { sortBy: "amount", sortOrder: "asc" },
      idsOf(ds),
      noLocations,
    );
    expect(out.map((e) => e.narration)).toEqual(["a", "c", "b"]);
  });

  it("applies date cursors exclusively and amount range filters", () => {
    const afterFirst = runLegacyJournal(
      ds,
      { after: "2024-01-01", sortOrder: "asc" },
      idsOf(ds),
      noLocations,
    );
    expect(afterFirst.map((e) => e.narration)).toEqual(["b", "c"]);

    const ranged = runLegacyJournal(
      ds,
      { amountMin: 15, amountMax: 25 },
      idsOf(ds),
      noLocations,
    );
    expect(ranged.map((e) => e.narration)).toEqual(["c"]);
  });

  it("detailed mode adds entry_hash/entry_type and strips source meta", () => {
    const withMeta = [
      {
        ...tx("2024-01-01", "a", "10"),
        meta: { note: "keep" },
      } as unknown as DirectiveJson,
    ];
    const ids = idsOf(withMeta);
    const out = runLegacyJournal(
      withMeta,
      { detailed: true },
      ids,
      noLocations,
    );
    expect(out[0].entry_hash).toBe("id-0");
    expect(out[0].entry_type).toBe("transaction");
    expect(out[0].meta).toEqual({ note: "keep" });
  });

  // w31-routine/281: compared as text, "[expenses" matched no account and answered
  // an empty journal, where `bea report` refuses the pattern.
  it("refuses an account pattern Python's re cannot compile", () => {
    const run = () =>
      runLegacyJournal(
        ds,
        { accountFilter: "[expenses" },
        idsOf(ds),
        noLocations,
      );
    expect(run).toThrow(BadUserInputError);
    expect(run).toThrow(
      "Invalid account filter '[expenses': unterminated character set.",
    );
  });

  // w21/328: w21/113 fixed the main journal's account filter only; this endpoint
  // still matched substrings, so a picker naming Assets:Cash also got CashApp.
  describe("account filter", () => {
    const entry = (account: string, narration: string): DirectiveJson =>
      ({
        type: "transaction",
        date: "2024-01-01",
        flag: "*",
        payee: "P",
        narration,
        tags: [],
        links: [],
        meta: {},
        postings: [
          { account, units: { number: "5", currency: "USD" } },
          {
            account: "Equity:Opening",
            units: { number: "-5", currency: "USD" },
          },
        ],
      }) as unknown as DirectiveJson;
    const accounts = [
      entry("Assets:Cash", "cash"),
      entry("Assets:CashApp", "cashapp"),
      entry("Assets:Cash:Wallet", "wallet"),
    ];
    const narrationsFor = (accountFilter: string) =>
      runLegacyJournal(
        accounts,
        { accountFilter, sortOrder: "asc" },
        idsOf(accounts),
        noLocations,
      )
        .map((e) => e.narration)
        .sort();

    it("matches the account and its children, not a longer name", () => {
      expect(narrationsFor("Assets:Cash")).toEqual(["cash", "wallet"]);
    });

    it("matches no partial component", () => {
      expect(narrationsFor("Assets:Cas")).toEqual([]);
    });

    it("answers a pattern too complex to run as the caller's bad input", () => {
      expect(() => narrationsFor("(.|.)*Z")).toThrow(BadUserInputError);
      expect(() => narrationsFor("(.|.)*Z")).toThrow(
        /^Account filter is too complex: /,
      );
      expect(narrationsFor("^Assets:Cash(App)?$")).toEqual(["cash", "cashapp"]);
    });

    it("matches a run of components anywhere, case-insensitively", () => {
      expect(narrationsFor("cash:wallet")).toEqual(["wallet"]);
      // "Cash" is a whole component of two accounts, and part of CashApp.
      expect(narrationsFor("Cash")).toEqual(["cash", "wallet"]);
    });

    it("keeps regex syntax working", () => {
      expect(narrationsFor("^Assets:Cash(App)?$")).toEqual(["cash", "cashapp"]);
    });
  });
});
