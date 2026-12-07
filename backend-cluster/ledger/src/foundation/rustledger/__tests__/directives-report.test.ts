import type { DirectiveJson } from "@rustledger/wasm";
import {
  accountsForPayee,
  collectAttributes,
  collectDocuments,
  collectEvents,
  commodityPairsWithPrices,
  entriesCountPerType,
} from "../directives-report";
import { parseDateRange } from "../directive-filter";

// A representative parsed ledger covering the directive arms the reports read.
const DIRECTIVES: DirectiveJson[] = [
  {
    type: "open",
    date: "2024-01-01",
    account: "Assets:Checking",
    currencies: ["USD"],
  },
  {
    type: "open",
    date: "2024-01-01",
    account: "Income:Salary",
    currencies: ["USD"],
  },
  {
    type: "open",
    date: "2023-01-01",
    account: "Expenses:Food",
    currencies: ["USD", "EUR"],
  },
  {
    type: "transaction",
    date: "2024-01-15",
    flag: "*",
    payee: "Employer",
    narration: "Salary",
    tags: ["income"],
    links: ["ref-1"],
    postings: [
      {
        account: "Assets:Checking",
        units: { number: "3000.00", currency: "USD" },
      },
      {
        account: "Income:Salary",
        units: { number: "-3000.00", currency: "USD" },
      },
    ],
  },
  {
    type: "transaction",
    date: "2025-02-20",
    flag: "*",
    payee: "Store",
    narration: "Groceries",
    tags: ["food"],
    links: [],
    postings: [
      {
        account: "Assets:Checking",
        units: { number: "-9.99", currency: "EUR" },
      },
      { account: "Expenses:Food", units: { number: "9.99", currency: "EUR" } },
    ],
  },
  {
    type: "balance",
    date: "2024-02-01",
    account: "Assets:Checking",
    amount: { number: "3000.00", currency: "USD" },
  },
  {
    type: "price",
    date: "2024-01-10",
    currency: "EUR",
    amount: { number: "1.10", currency: "USD" },
  },
  {
    type: "event",
    date: "2024-03-01",
    event_type: "location",
    value: "Berlin",
  },
  {
    type: "document",
    date: "2024-04-01",
    account: "Expenses:Food",
    path: "receipts/r1.pdf",
    tags: ["receipt"],
    links: ["ref-2"],
    meta: {
      "receipt-id": "r1",
      reviewed: true,
      total: { number: "12.50", currency: "USD" },
    },
  },
];

describe("entriesCountPerType", () => {
  it("counts directives by type", () => {
    expect(entriesCountPerType(DIRECTIVES)).toEqual({
      open: 3,
      transaction: 2,
      balance: 1,
      price: 1,
      event: 1,
      document: 1,
    });
  });

  it("returns an empty object for no directives", () => {
    expect(entriesCountPerType([])).toEqual({});
  });
});

describe("collectAttributes", () => {
  const attrs = collectAttributes(DIRECTIVES);

  it("collects and recency-ranks the opened/closed account set", () => {
    expect(attrs.accounts).toEqual([
      "Assets:Checking",
      "Expenses:Food",
      "Income:Salary",
    ]);
  });

  it("collects payees and narrations from transactions", () => {
    expect(attrs.payees).toEqual(["Store", "Employer"]);
    expect(attrs.narrations).toEqual(["Groceries", "Salary"]);
  });

  it("collects tags and links from transactions and documents", () => {
    expect(attrs.tags).toEqual(["food", "income", "receipt"]);
    expect(attrs.links).toEqual(["ref-1", "ref-2"]);
  });

  it("collects the tags and links the parse restored on a note (w31-routine/144)", () => {
    const directives = [
      {
        type: "transaction",
        date: "2026-02-01",
        flag: "*",
        payee: "qa",
        narration: "fund",
        tags: ["qa-trip"],
        links: ["qa-link"],
        postings: [],
      },
      {
        type: "note",
        date: "2026-03-05",
        account: "Assets:Qa:Wallet",
        comment: "qa note",
        tags: ["qa-notetag"],
        links: ["qa-notelink"],
      },
      // A note with no tags or links has neither field.
      {
        type: "note",
        date: "2026-03-06",
        account: "Assets:Qa:Wallet",
        comment: "plain",
      },
    ] as DirectiveJson[];

    const attributes = collectAttributes(directives);
    expect(attributes.tags).toEqual(["qa-notetag", "qa-trip"]);
    expect(attributes.links).toEqual(["qa-link", "qa-notelink"]);
  });

  it("sorts tags and links with Python's case-sensitive ordering", () => {
    const directives: DirectiveJson[] = [
      {
        type: "document",
        date: "2024-01-01",
        account: "Assets:Checking",
        path: "receipt.pdf",
        tags: ["zeta", "Alpha"],
        links: ["z-link", "A-link"],
      },
    ];

    expect(collectAttributes(directives).tags).toEqual(["Alpha", "zeta"]);
    expect(collectAttributes(directives).links).toEqual(["A-link", "z-link"]);
  });

  it("collects and recency-ranks transaction units/cost currencies", () => {
    expect(attrs.currencies).toEqual(["EUR", "USD"]);
  });

  it("collects active years newest-first", () => {
    expect(attrs.years).toEqual(["2025", "2024", "2023"]);
  });

  it("uses fiscal-year labels when fiscal_year_end is non-calendar", () => {
    expect(collectAttributes(DIRECTIVES, "06-30").years).toEqual([
      "FY2025",
      "FY2024",
      "FY2023",
    ]);
  });

  describe("fiscal years as Fava 1.31 numbers them (w31-routine/211)", () => {
    const dated = (dates: string[]): DirectiveJson[] =>
      dates.map((date) => ({
        type: "transaction",
        date,
        flag: "*",
        narration: "x",
        tags: [],
        links: [],
        postings: [],
      }));
    const DATES = ["2026-01-15", "2026-03-31", "2026-05-01", "2028-02-29"];
    // Fava 1.31 `get_active_years` for one entry on each of `DATES`.
    const FAVA: Record<string, string[]> = {
      "15-31": ["FY2025", "FY2025", "FY2026", "FY2027"],
      "13-31": ["FY2025", "FY2026", "FY2026", "FY2028"],
      "24-31": ["FY2025", "FY2025", "FY2025", "FY2027"],
      "02-28": ["FY2026", "FY2027", "FY2027", "FY2028"],
      "06-30": ["FY2026", "FY2026", "FY2026", "FY2028"],
      "12-31": ["2026", "2026", "2026", "2028"],
    };

    for (const [fye, expected] of Object.entries(FAVA)) {
      it(`lists each entry under its ${fye} year, whose FY period holds it`, () => {
        DATES.forEach((date, index) => {
          const [label] = collectAttributes(dated([date]), fye).years;
          expect(label).toBe(expected[index]);
          const period = parseDateRange(label, fye);
          expect(period).toBeDefined();
          expect(date >= period!.begin && date < period!.end).toBe(true);
        });
      });
    }

    it("lists both fiscal years of a January-August ledger under 15-31", () => {
      const months = ["01", "02", "03", "04", "05", "06", "07", "08"];
      const directives = dated(months.map((month) => `2026-${month}-10`));
      expect(collectAttributes(directives, "15-31").years).toEqual([
        "FY2026",
        "FY2025",
      ]);
    });

    it("keeps calendar years for a month outside 1-24", () => {
      for (const fye of ["00-31", "25-31", "99-31"]) {
        expect(collectAttributes(dated(DATES), fye).years).toEqual([
          "2028",
          "2026",
        ]);
      }
    });
  });

  it("includes a posting cost currency but not declaration-only currencies", () => {
    const directives: DirectiveJson[] = [
      {
        type: "open",
        date: "2024-01-01",
        account: "Assets:Stock",
        currencies: ["HOOL"],
      },
      {
        type: "open",
        date: "2024-01-01",
        account: "Assets:Cash",
        currencies: ["USD"],
      },
      { type: "commodity", date: "2024-01-01", currency: "UNUSED" },
      {
        type: "transaction",
        date: "2024-02-01",
        flag: "*",
        narration: "Buy",
        tags: [],
        links: [],
        postings: [
          {
            account: "Assets:Stock",
            units: { number: "1", currency: "HOOL" },
            cost: { currency: "USD" },
          },
          {
            account: "Assets:Cash",
            units: { number: "-10", currency: "USD" },
          },
        ],
      },
    ];

    expect(collectAttributes(directives).currencies).toEqual(["USD", "HOOL"]);
  });
});

describe("accountsForPayee", () => {
  it("returns all accounts with the payee's accounts ranked first", () => {
    expect(accountsForPayee(DIRECTIVES, "Employer")).toEqual([
      "Assets:Checking",
      "Income:Salary",
      "Expenses:Food",
    ]);
  });

  it("returns the alphabetical account fallback for an unknown payee", () => {
    expect(accountsForPayee(DIRECTIVES, "Nobody")).toEqual([
      "Assets:Checking",
      "Expenses:Food",
      "Income:Salary",
    ]);
  });
});

describe("commodityPairsWithPrices", () => {
  const priceDirectives: DirectiveJson[] = [
    {
      type: "price",
      date: "2024-01-10",
      currency: "EUR",
      amount: { number: "1.10", currency: "USD" },
    },
    {
      type: "price",
      date: "2024-01-11",
      currency: "EUR",
      amount: { number: "1.12", currency: "USD" },
    },
    // same-day later price should win (keep-last-per-day)
    {
      type: "price",
      date: "2024-01-11",
      currency: "EUR",
      amount: { number: "1.13", currency: "USD" },
    },
    {
      type: "price",
      date: "2024-01-10",
      currency: "AAPL",
      amount: { number: "190.00", currency: "USD" },
    },
  ];

  it("builds forward pairs with exact source rates, last-per-day", () => {
    const pairs = commodityPairsWithPrices(priceDirectives, ["USD"]);
    const eurUsd = pairs.find((p) => p.base === "EUR" && p.quote === "USD");
    expect(eurUsd).toBeDefined();
    expect(eurUsd?.prices).toEqual([
      { date: "2024-01-10", value: "1.10" },
      { date: "2024-01-11", value: "1.13" },
    ]);
    const aapl = pairs.find((p) => p.base === "AAPL" && p.quote === "USD");
    expect(aapl?.prices).toEqual([{ date: "2024-01-10", value: "190.00" }]);
    // No reverse pair when USD is the only operating currency and EUR is not.
    expect(pairs.some((p) => p.base === "USD")).toBe(false);
  });

  it("emits the reverse pair with inverse rates when both are operating currencies", () => {
    const pairs = commodityPairsWithPrices(priceDirectives, ["USD", "EUR"]);
    const usdEur = pairs.find((p) => p.base === "USD" && p.quote === "EUR");
    expect(usdEur).toBeDefined();
    // 1/1.10 and 1/1.13, high precision
    expect(usdEur?.prices[0].date).toBe("2024-01-10");
    expect(usdEur?.prices[0].value.startsWith("0.909090909")).toBe(true);
  });

  it("keeps one pair for a commodity quoted equally often in each direction (w21/208)", () => {
    const tied = [
      {
        type: "price",
        date: "2026-09-01",
        currency: "QACOIN",
        amount: { number: "62000.00", currency: "USD" },
      },
      {
        type: "price",
        date: "2026-10-01",
        currency: "USD",
        amount: { number: "0.0000140", currency: "QACOIN" },
      },
    ] as unknown as Parameters<typeof commodityPairsWithPrices>[0];
    const pairs = commodityPairsWithPrices(tied, ["USD"]);
    expect(pairs.map((p) => `${p.base}/${p.quote}`)).toEqual(["QACOIN/USD"]);
    // Both directions' quotes sit in the one pair's history.
    expect(pairs[0].prices.map((point) => point.date)).toEqual([
      "2026-09-01",
      "2026-10-01",
    ]);
    // Operating currencies on both sides still list both directions, once.
    const both = commodityPairsWithPrices(tied, ["USD", "QACOIN"]);
    expect(both.map((p) => `${p.base}/${p.quote}`)).toEqual([
      "QACOIN/USD",
      "USD/QACOIN",
    ]);
  });

  describe("a day quoted both ways (w31-routine/167)", () => {
    const price = (
      date: string,
      base: string,
      number: string,
      quote: string,
    ): DirectiveJson =>
      ({
        type: "price",
        date,
        currency: base,
        amount: { number, currency: quote },
      }) as DirectiveJson;
    const usdBefore = price("2026-08-31", "USD", "0.90", "EUR");
    const eurUsd = price("2026-09-01", "EUR", "1.10", "USD");
    const usdEur = price("2026-09-01", "USD", "0.80", "EUR");

    it("lists the rate the direction quoted less often sets, in either line order", () => {
      // USD→EUR is quoted twice by 2026-09-01 and EUR→USD once, so the
      // EUR→USD quote wins the day: USD→EUR is 1/1.10, not 0.80.
      for (const order of [
        [usdBefore, eurUsd, usdEur],
        [usdBefore, usdEur, eurUsd],
      ]) {
        expect(commodityPairsWithPrices(order, ["USD"])).toEqual([
          {
            base: "USD",
            quote: "EUR",
            prices: [
              { date: "2026-08-31", value: "0.90" },
              { date: "2026-09-01", value: "0.9090909090909090909090909091" },
            ],
          },
        ]);
        // The reverse pair keeps the winning quote's source string.
        const reverse = commodityPairsWithPrices(order, ["USD", "EUR"]).find(
          (pair) => pair.base === "EUR",
        );
        expect(reverse?.prices).toEqual([
          { date: "2026-08-31", value: "1.111111111111111111111111111" },
          { date: "2026-09-01", value: "1.10" },
        ]);
      }
    });

    it("settles a tie by the quote from the later currency, in either line order", () => {
      for (const order of [
        [usdEur, eurUsd],
        [eurUsd, usdEur],
      ]) {
        expect(commodityPairsWithPrices(order, ["USD"])).toEqual([
          {
            base: "EUR",
            quote: "USD",
            prices: [{ date: "2026-09-01", value: "1.25" }],
          },
        ]);
      }
    });

    it("leaves no inverse point for a zero quote that wins the day", () => {
      const pairs = commodityPairsWithPrices(
        [
          usdBefore,
          price("2026-09-01", "USD", "0.85", "EUR"),
          price("2026-09-01", "EUR", "0", "USD"),
        ],
        ["USD", "EUR"],
      );
      expect(pairs.find((pair) => pair.base === "EUR")?.prices).toEqual([
        { date: "2026-08-31", value: "1.111111111111111111111111111" },
        { date: "2026-09-01", value: "0" },
      ]);
      expect(pairs.find((pair) => pair.base === "USD")?.prices).toEqual([
        { date: "2026-08-31", value: "0.90" },
      ]);
    });
  });

  it("uses 28 significant digits for inverse rates", () => {
    const pairs = commodityPairsWithPrices(
      [
        {
          type: "price",
          date: "2024-01-01",
          currency: "EUR",
          amount: { number: "30", currency: "USD" },
        },
      ],
      ["EUR", "USD"],
    );
    expect(pairs.find((pair) => pair.base === "USD")?.prices[0].value).toBe(
      "0.03333333333333333333333333333",
    );
  });

  it("returns an empty list when there are no price directives", () => {
    expect(
      commodityPairsWithPrices(
        [
          {
            type: "open",
            date: "2024-01-01",
            account: "Assets:Cash",
            currencies: ["USD"],
          },
        ],
        ["USD"],
      ),
    ).toEqual([]);
  });
});

describe("collectEvents", () => {
  it("extracts event directives", () => {
    expect(collectEvents(DIRECTIVES)).toEqual([
      { date: "2024-03-01", type: "location", value: "Berlin" },
    ]);
  });
});

describe("collectDocuments", () => {
  it("extracts document directives with tags/links defaulted", () => {
    expect(collectDocuments(DIRECTIVES)).toEqual([
      {
        date: "2024-04-01",
        account: "Expenses:Food",
        path: "receipts/r1.pdf",
        tags: ["receipt"],
        links: ["ref-2"],
        meta: {
          "receipt-id": "r1",
          reviewed: true,
          total: { number: "12.50", currency: "USD" },
        },
      },
    ]);
  });
});
