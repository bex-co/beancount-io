import { describe, expect, it } from "vitest";
import {
  pricedTransactionsOf,
  pricedTransactionsQuery,
  weighPricedPostings,
} from "../priced-transactions";
import { BUY_EUROS, DINNER } from "./fixtures/priced-exchange";
import {
  DirectiveType,
  type JournalDirectiveType,
} from "@/common/types/journal";

describe("the period's priced transactions (w5/1521)", () => {
  it("reads the activity read's scope, narrowed to a priced posting", () => {
    expect(
      pricedTransactionsQuery({
        time: "2025-06",
        account: "",
        activityFilter: '(#trip) any(account:"^Assets:Checking$")',
      }),
    ).toEqual({
      directiveTypes: [DirectiveType.TRANSACTION],
      time: "2025-06",
      account: undefined,
      filter: '(#trip) any(account:"^Assets:Checking$") any(price:".")',
      limit: 1000,
    });
  });

  it("keeps only the postings a price weighs, as Fava's price_weighted", () => {
    const sale = {
      ...DINNER,
      date: "2025-07-01",
      narration: "",
      payee: "Broker",
      postings: [
        {
          account: "Assets:Brokerage:VBMPX",
          units: { number: "-3", currency: "VBMPX" },
          cost: { number: "139.94", currency: "USD", date: "", label: null },
          price: { number: "150.00", currency: "USD" },
        },
        ...DINNER.postings,
      ],
    };
    const balance = {
      entry_hash: "balance",
      directive_type: DirectiveType.BALANCE,
      date: "2025-07-02",
      account: "Assets:Checking",
    };

    expect(
      pricedTransactionsOf([
        sale,
        balance,
      ] as unknown as JournalDirectiveType[]),
    ).toEqual([
      {
        date: "2025-07-01",
        description: "Broker",
        postings: [
          {
            account: "Expenses:Travel",
            units: { number: "50.00", currency: "EUR" },
            price: { number: "1.12", currency: "USD" },
          },
        ],
      },
    ]);
  });

  it("reweighs a priced purchase in its interval and lists a priced exchange of cash", () => {
    const intervals = [
      {
        date: "2025-03-31",
        accountChanges: {
          "Assets:EurBank": { EUR: "1000.00" },
          "Assets:Checking": { USD: "-1100.00" },
        },
      },
      {
        date: "2025-06-30",
        accountChanges: {
          "Expenses:Travel": { EUR: "70.00" },
          "Assets:Checking": { USD: "-56.00" },
          "Assets:EurBank": { EUR: "-20.00" },
        },
      },
    ];
    const { intervals: weighed, exchanges } = weighPricedPostings(
      intervals,
      pricedTransactionsOf([BUY_EUROS, DINNER] as JournalDirectiveType[]),
      (account) => /Checking|Bank/.test(account),
    );

    // 20.00 EUR of the month's travel was paid in euros; 50.00 EUR @ 1.12
    // USD was paid 56.00 USD.
    expect(weighed[1].accountChanges["Expenses:Travel"]).toEqual({
      EUR: "20.00",
      USD: "56.0000",
    });
    expect(weighed[0].accountChanges).toEqual(intervals[0].accountChanges);
    expect(
      [...exchanges].map(([date, listed]) => [
        date,
        listed.map(({ description }) => description),
      ]),
    ).toEqual([["2025-03-31", ["buy euros"]]]);
    // The read's own intervals are left as they were.
    expect(intervals[1].accountChanges["Expenses:Travel"]).toEqual({
      EUR: "70.00",
    });
  });
});
