import type { DirectiveJson } from "@rustledger/wasm";
import {
  accountJournal,
  buildScaledPriceMap,
} from "../journal-running-balance";

/**
 * w31-routine/483: a register's last row is valued on its own date, so a
 * quote that moved after the last posting left it short of the trial
 * balance (10 HOOL bought at 10.00 USD and quoted 15.00 USD later ended at
 * 100.00 USD where the trial balance reads 150.00). `closing` is the figure a
 * register closes with, as `bea report register`'s closing row (w22/m3/t002).
 */
const price = (date: string, number: string): DirectiveJson => ({
  type: "price",
  date,
  currency: "HOOL",
  amount: { number, currency: "USD" },
});

const BUY: DirectiveJson = {
  type: "transaction",
  date: "2026-11-03",
  flag: "*",
  narration: "buy",
  tags: [],
  links: [],
  postings: [
    {
      account: "Assets:Broker",
      units: { number: "10", currency: "HOOL" },
      cost: {
        number: { kind: "per_unit", value: "10.00" },
        currency: "USD",
        date: "2026-11-03",
      },
    },
    { account: "Assets:Cash", units: { number: "-100.00", currency: "USD" } },
  ],
} as DirectiveJson;

const QUOTED = [
  price("2026-11-02", "10.00"),
  BUY,
  price("2026-11-20", "15.00"),
];

function broker(directives: DirectiveJson[], conversion: string) {
  const journal = accountJournal(directives, "Assets:Broker", {
    conversion,
    prices: buildScaledPriceMap(directives),
    flowRoots: ["Income", "Expenses"],
  });
  const last = journal.items.at(-1)!.balance;
  return { last, closing: (date: string) => journal.closing(date, last) };
}

describe("accountJournal closing (w31-routine/483)", () => {
  it.each(["USD", "at_value"])(
    "values the holdings at the as-of date under %s",
    (conversion) => {
      const { last, closing } = broker(QUOTED, conversion);

      expect(last).toEqual({ USD: "100.00" });
      expect(closing("2026-11-20")).toEqual({ USD: "150.00" });
    },
  );

  it("is null while the quote has not moved since the last row", () => {
    expect(broker(QUOTED, "USD").closing("2026-11-19")).toBeNull();
  });

  it("is null when the later quote is the same number at another scale", () => {
    const directives = [
      price("2026-11-02", "10.00"),
      BUY,
      price("2026-11-20", "10.0"),
    ];

    expect(broker(directives, "USD").closing("2026-11-20")).toBeNull();
  });

  it.each(["units", "at_cost", "units_by_cost"])(
    "is null under %s, which reads no price",
    (conversion) => {
      expect(broker(QUOTED, conversion).closing("2026-11-20")).toBeNull();
    },
  );

  it("is null for a flow, which no later quote revalues (w1/337)", () => {
    const directives: DirectiveJson[] = [
      {
        type: "price",
        date: "2026-01-01",
        currency: "EUR",
        amount: { number: "1.00", currency: "USD" },
      },
      {
        type: "transaction",
        date: "2026-01-15",
        flag: "*",
        narration: "trip",
        tags: [],
        links: [],
        postings: [
          {
            account: "Expenses:Travel",
            units: { number: "100.00", currency: "EUR" },
          },
          {
            account: "Assets:Cash",
            units: { number: "-100.00", currency: "EUR" },
          },
        ],
      },
      {
        type: "price",
        date: "2026-02-01",
        currency: "EUR",
        amount: { number: "2.00", currency: "USD" },
      },
    ];
    const travel = accountJournal(directives, "Expenses:Travel", {
      conversion: "USD",
      prices: buildScaledPriceMap(directives),
      flowRoots: ["Income", "Expenses"],
    });
    const cash = accountJournal(directives, "Assets:Cash", {
      conversion: "USD",
      prices: buildScaledPriceMap(directives),
      flowRoots: ["Income", "Expenses"],
    });

    expect(
      travel.closing("2026-02-01", travel.items.at(-1)!.balance),
    ).toBeNull();
    // The same euros held as an asset are revalued.
    expect(cash.closing("2026-02-01", cash.items.at(-1)!.balance)).toEqual({
      USD: "-200.0000",
    });
  });
});
