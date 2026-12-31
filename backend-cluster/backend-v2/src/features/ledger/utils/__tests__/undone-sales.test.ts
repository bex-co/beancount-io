import { DirectiveType } from "@/foundation/fava";
import type { JournalTransactionPublic } from "@/foundation/fava";
import { accountPredicate } from "../account-matcher";
import { composeGains, lotEntryAccounts } from "../gains";

/**
 * w1/733. An entry that puts units back into a lot the account sold them
 * from was read as a purchase, so an undone sale stayed in the hosted
 * capital gains beside the right one. The cases are those of
 * `cli/tests/test_report_capital_gains_undone.py`, and answer the same rows.
 */
const LOT = "{60000.00 USD, 2026-01-10}";
const OLD = "{60000.00 USD, 2025-01-10}";
const DAY = "{100.00 USD, 2026-03-02}";
const SHORT = "{100.00 USD, 2026-01-10}";

/** One entry: each leg `account number currency [{cost, date}] [@ price]`, as the ledger books it. */
const entry = (date: string, ...legs: string[]): JournalTransactionPublic => ({
  date,
  entry_hash: "",
  directive_type: DirectiveType.Transaction,
  flag: "*",
  postings: legs.map((text) => {
    const [, account, number, currency, , cost, day, , price] =
      /^(\S+) (\S+) (\w+)( \{(\S+) USD, (\S+)\})?( @ (\S+) USD)?$/.exec(text)!;
    return {
      account: account!,
      units: { number: number!, currency: currency! },
      cost: cost ? { number: cost, currency: "USD", date: day! } : null,
      price: price ? { number: price, currency: "USD" } : null,
    };
  }),
});

const buy = entry(
  "2026-01-10",
  `Assets:Coins 0.10 BTC ${LOT}`,
  "Assets:Bank -6000.00 USD",
);
const buyOld = entry(
  "2025-01-10",
  `Assets:Coins 1 BTC ${OLD}`,
  "Assets:Bank -60000.00 USD",
);
const buyDay = entry(
  "2026-03-02",
  `Assets:Coins 5 X ${DAY}`,
  "Assets:Bank -500.00 USD",
);
const sellDay = entry(
  "2026-03-02",
  `Assets:Coins -5 X ${DAY} @ 110.00 USD`,
  "Assets:Bank 550.00 USD",
  "Income:Gains -50.00 USD",
);
const short = entry(
  "2026-01-10",
  `Assets:Coins -2 X ${SHORT}`,
  "Assets:Bank 200.00 USD",
);

/** A sale of coins bought at 60000.00 (`sign` 1), or the entry that undoes it (-1). */
const trade =
  (sign: 1 | -1) =>
  (date: string, units: number, price: number, lot = LOT) => {
    const cash = sign * units * price;
    const gain = sign * units * (price - 60000);
    return entry(
      date,
      `Assets:Coins ${(-sign * units).toFixed(2)} BTC ${lot} @ ${price}.00 USD`,
      `Assets:Bank ${cash.toFixed(2)} USD`,
      `Income:Gains ${(-gain).toFixed(2)} USD`,
    );
  };
const sell = trade(1);
const undo = trade(-1);
const sold = sell("2026-08-01", 0.03, 80000);

const ROOTS = ["Assets", "Liabilities", "Equity", "Income", "Expenses"];

/** The report of entries given oldest first, each entry's hash its place. */
const report = (
  entries: JournalTransactionPublic[],
  options: { account?: string; start?: string; end?: string } = {},
) => {
  const accounts = lotEntryAccounts(entries);
  const matches = accountPredicate(options.account, ROOTS, accounts);
  return composeGains({
    transactions: entries
      .map((one, place) => ({ ...one, entry_hash: `h${place}` }))
      .reverse(),
    window: null,
    // The filter was matched against these accounts only.
    inScope: (name) => {
      expect(accounts).toContain(name);
      return matches(name);
    },
    roots: ROOTS,
    start: options.start ?? null,
    end: options.end ?? null,
  });
};

type Figures = [sold: string, quantity: string, gain: string, held: number];
const figures = (answer: ReturnType<typeof report>): Figures[] =>
  answer.rows.map((row) => [
    row.sold,
    row.quantity.number,
    row.gain.number,
    row.held_days!,
  ]);

describe("an undone sale", () => {
  it.each<[string, JournalTransactionPublic[], Figures[]]>([
    [
      "recorded again at the right price",
      [
        buy,
        sold,
        undo("2026-08-01", 0.03, 80000),
        sell("2026-08-01", 0.03, 70000),
      ],
      [
        ["2026-08-01", "0.03", "600", 203],
        ["2026-08-01", "-0.03", "-600", 203],
        ["2026-08-01", "0.03", "300", 203],
      ],
    ],
    [
      "undone after the lot's anniversary",
      [buy, sold, undo("2027-02-01", 0.03, 80000)],
      [
        ["2026-08-01", "0.03", "600", 203],
        ["2027-02-01", "-0.03", "-600", 203],
      ],
    ],
    [
      "undone in part",
      [buy, sell("2026-08-01", 0.06, 80000), undo("2026-08-09", 0.02, 80000)],
      [
        ["2026-08-01", "0.06", "1200", 203],
        ["2026-08-09", "-0.02", "-400", 203],
      ],
    ],
    [
      "undone with more units than were sold",
      [buy, sold, undo("2026-08-09", 0.05, 80000)],
      [
        ["2026-08-01", "0.03", "600", 203],
        ["2026-08-09", "-0.03", "-600", 203],
      ],
    ],
    [
      "undone twice",
      [
        buy,
        sold,
        undo("2026-08-09", 0.03, 80000),
        undo("2026-08-10", 0.03, 80000),
      ],
      [
        ["2026-08-01", "0.03", "600", 203],
        ["2026-08-09", "-0.03", "-600", 203],
      ],
    ],
    [
      "undone by an entry above it that day",
      [buy, undo("2026-08-01", 0.03, 80000), sold],
      [
        ["2026-08-01", "-0.03", "-600", 203],
        ["2026-08-01", "0.03", "600", 203],
      ],
    ],
    [
      "not undone by an entry of an earlier day",
      [buy, undo("2026-07-01", 0.03, 80000), sold],
      [["2026-08-01", "0.03", "600", 203]],
    ],
    [
      "undone at its price beside another",
      [
        buy,
        sold,
        sell("2026-08-05", 0.03, 90000),
        undo("2026-08-09", 0.03, 80000),
      ],
      [
        ["2026-08-01", "0.03", "600", 203],
        ["2026-08-05", "0.03", "900", 207],
        ["2026-08-09", "-0.03", "-600", 203],
      ],
    ],
    [
      "of as many units among two at one price",
      [
        buyOld,
        sell("2026-01-05", 0.05, 80000, OLD),
        sell("2026-01-15", 0.03, 80000, OLD),
        undo("2026-02-01", 0.05, 80000, OLD),
      ],
      [
        ["2026-01-05", "0.05", "1000", 360],
        ["2026-01-15", "0.03", "600", 370],
        ["2026-02-01", "-0.05", "-1000", 360],
      ],
    ],
    [
      "undone together with another, the later one first",
      [
        buyOld,
        sell("2026-01-05", 0.05, 80000, OLD),
        sell("2026-01-15", 0.03, 80000, OLD),
        undo("2026-02-01", 0.08, 80000, OLD),
      ],
      [
        ["2026-01-05", "0.05", "1000", 360],
        ["2026-01-15", "0.03", "600", 370],
        ["2026-02-01", "-0.03", "-600", 370],
        ["2026-02-01", "-0.05", "-1000", 360],
      ],
    ],
    [
      "at a loss booked to expenses",
      [
        buy,
        entry(
          "2026-08-01",
          `Assets:Coins -0.03 BTC ${LOT} @ 50000.00 USD`,
          "Assets:Bank 1500.00 USD",
          "Expenses:Losses 300.00 USD",
        ),
        entry(
          "2026-08-02",
          `Assets:Coins 0.03 BTC ${LOT} @ 50000.00 USD`,
          "Assets:Bank -1500.00 USD",
          "Expenses:Losses -300.00 USD",
        ),
      ],
      [
        ["2026-08-01", "0.03", "-300", 203],
        ["2026-08-02", "-0.03", "300", 203],
      ],
    ],
    [
      "at its cost",
      [
        buy,
        entry(
          "2026-08-01",
          `Assets:Coins -0.03 BTC ${LOT} @ 60000.00 USD`,
          "Assets:Bank 1800.00 USD",
        ),
        entry(
          "2026-08-02",
          `Assets:Coins 0.03 BTC ${LOT} @ 60000.00 USD`,
          "Assets:Bank -1800.00 USD",
        ),
      ],
      [
        ["2026-08-01", "0.03", "0", 203],
        ["2026-08-02", "-0.03", "0", 203],
      ],
    ],
    [
      "corrected in one entry",
      [
        buy,
        sold,
        entry(
          "2026-08-02",
          `Assets:Coins 0.03 BTC ${LOT} @ 80000.00 USD`,
          `Assets:Coins -0.03 BTC ${LOT} @ 70000.00 USD`,
          "Assets:Bank -300.00 USD",
          "Income:Gains 300.00 USD",
        ),
      ],
      [
        ["2026-08-01", "0.03", "600", 203],
        ["2026-08-02", "-0.03", "-600", 203],
        ["2026-08-02", "0.03", "300", 204],
      ],
    ],
    [
      "undone on the day its lot was bought",
      [
        buyDay,
        sellDay,
        entry(
          "2026-03-02",
          `Assets:Coins 5 X ${DAY} @ 110.00 USD`,
          "Assets:Bank -550.00 USD",
          "Income:Gains 50.00 USD",
        ),
      ],
      [
        ["2026-03-02", "5", "50", 0],
        ["2026-03-02", "-5", "-50", 0],
      ],
    ],
    [
      "that was a cover of a short",
      [
        short,
        entry(
          "2026-02-01",
          `Assets:Coins 1 X ${SHORT} @ 80.00 USD`,
          "Assets:Bank -80.00 USD",
          "Income:Gains -20.00 USD",
        ),
        entry(
          "2026-02-02",
          `Assets:Coins -1 X ${SHORT} @ 80.00 USD`,
          "Assets:Bank 80.00 USD",
          "Income:Gains 20.00 USD",
        ),
      ],
      [
        ["2026-02-01", "1", "20", 22],
        ["2026-02-02", "-1", "-20", 22],
      ],
    ],
  ])("%s is taken back as `bea` does", (_, entries, expected) => {
    const answer = report(entries);
    expect(figures(answer)).toEqual(expected);
    expect(answer.unpriced_reductions).toEqual([]);
  });

  it("is a row with every figure negative, in the sale's bucket and account", () => {
    const entries = [buy, sold, undo("2027-02-01", 0.03, 80000)];
    const [sale, back] = report(entries).rows;
    expect(back).toEqual({
      ...sale,
      sold: "2027-02-01",
      quantity: { number: "-0.03", currency: "BTC" },
      proceeds: { number: "-2400", currency: "USD" },
      basis: { number: "-1800", currency: "USD" },
      gain: { number: "-600", currency: "USD" },
    });

    const nextYear = report(entries, { start: "2027-01-01" });
    expect(nextYear.rows).toEqual([back]);
    expect(nextYear.totals).toEqual({
      one_year_or_less: { USD: "-600" },
      more_than_one_year: {},
      holding_unknown: {},
    });
    expect(report(entries, { account: "Assets:Bank" }).rows).toEqual([]);
  });

  it("without a price is listed with a negative quantity, the sale still counted", () => {
    const back = entry(
      "2026-08-02",
      `Assets:Coins 0.03 BTC ${LOT}`,
      "Assets:Bank -2400.00 USD",
      "Income:Gains 600.00 USD",
    );
    const answer = report([buy, sold, back]);
    expect(figures(answer)).toEqual([["2026-08-01", "0.03", "600", 203]]);
    expect(answer.unpriced_reductions).toEqual([
      {
        date: "2026-08-02",
        entry_hash: "h2",
        account: "Assets:Coins",
        commodity: "BTC",
        acquired: "2026-01-10",
        label: null,
        quantity: { number: "-0.03", currency: "BTC" },
        cost: { number: "60000", currency: "USD" },
      },
    ]);
  });
});

describe("units that come into a sold lot and undo no sale", () => {
  const row: Figures = ["2026-08-01", "0.03", "600", 203];

  it.each<[string, JournalTransactionPublic[], Figures]>([
    [
      "bought back that day",
      [buyDay, sellDay, buyDay],
      ["2026-03-02", "5", "50", 0],
    ],
    [
      "bought back that day with a price and a fee",
      [
        buyDay,
        sellDay,
        entry(
          "2026-03-02",
          `Assets:Coins 5 X ${DAY} @ 100.50 USD`,
          "Expenses:Fees 1.00 USD",
          "Assets:Bank -501.00 USD",
        ),
      ],
      ["2026-03-02", "5", "50", 0],
    ],
    [
      "transferred out and back",
      [
        buy,
        sold,
        entry(
          "2026-08-02",
          `Assets:Coins -0.02 BTC ${LOT}`,
          `Assets:Wallet 0.02 BTC ${LOT}`,
        ),
        entry(
          "2026-08-03",
          `Assets:Wallet -0.02 BTC ${LOT}`,
          `Assets:Coins 0.02 BTC ${LOT}`,
        ),
      ],
      row,
    ],
    [
      "carried in from equity at a price",
      [
        buy,
        sold,
        entry(
          "2026-08-02",
          `Assets:Coins 0.02 BTC ${LOT} @ 80000.00 USD`,
          "Equity:Opening -1200.00 USD",
        ),
      ],
      row,
    ],
    [
      "given as a reward at a price",
      [
        buy,
        sold,
        entry(
          "2026-08-02",
          `Assets:Coins 0.02 BTC ${LOT} @ 80000.00 USD`,
          "Income:Rewards -1200.00 USD",
        ),
      ],
      row,
    ],
    [
      "split and split back",
      [
        buy,
        sold,
        entry(
          "2026-08-02",
          `Assets:Coins -0.07 BTC ${LOT}`,
          "Assets:Coins 0.14 BTC {30000.00 USD, 2026-01-10}",
        ),
        entry(
          "2026-08-03",
          "Assets:Coins -0.14 BTC {30000.00 USD, 2026-01-10}",
          `Assets:Coins 0.07 BTC ${LOT}`,
        ),
      ],
      row,
    ],
    [
      "put back by a return of capital undone",
      [
        buy,
        sold,
        entry(
          "2026-08-02",
          `Assets:Coins -0.07 BTC ${LOT}`,
          "Assets:Coins 0.07 BTC {59000.00 USD, 2026-01-10}",
          "Assets:Bank 70.00 USD",
        ),
        entry(
          "2026-08-03",
          "Assets:Coins -0.07 BTC {59000.00 USD, 2026-01-10}",
          `Assets:Coins 0.07 BTC ${LOT}`,
          "Assets:Bank -70.00 USD",
        ),
      ],
      row,
    ],
  ])("%s", (_, entries, expected) => {
    const answer = report(entries);
    expect(figures(answer)).toEqual([expected]);
    expect(
      answer.unpriced_reductions.filter((item) =>
        item.quantity.number.startsWith("-"),
      ),
    ).toEqual([]);
  });
});
