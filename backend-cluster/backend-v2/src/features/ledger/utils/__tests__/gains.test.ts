import BigNumber from "bignumber.js";
import { BadUserInputError } from "@/shared/errors";
import { DirectiveType } from "@/foundation/fava";
import type { JournalTransactionPublic } from "@/foundation/fava";
import { accountPredicate } from "../account-matcher";
import {
  composeGains,
  lotEntryAccounts,
  refuseBoundsOutsideTime,
  resolveGainsBounds,
  unevenTotalEntries,
} from "../gains";

const ROOTS = ["Assets", "Liabilities", "Equity", "Income", "Expenses"];

const txn = (
  date: string,
  postings: {
    account: string;
    number: string;
    currency?: string;
    cost?: {
      number: string;
      currency: string;
      date: string;
      label?: string | null;
    } | null;
    price?: { number: string; currency: string } | null;
  }[],
  extra: Partial<JournalTransactionPublic> = {},
): JournalTransactionPublic => ({
  date,
  entry_hash: `h-${date}`,
  directive_type: DirectiveType.Transaction,
  flag: "*",
  postings: postings.map((posting) => ({
    account: posting.account,
    units: { number: posting.number, currency: posting.currency ?? "HOOL" },
    cost: posting.cost === undefined ? null : posting.cost,
    price: posting.price === undefined ? null : posting.price,
  })),
  ...extra,
});

/** A purchase into `Assets:Broker` that opens the lot a later sale closes. */
const buy = (
  units: string,
  cost: { number: string; currency: string; date: string },
) =>
  txn(cost.date === "" ? "2022-01-01" : cost.date, [
    { account: "Assets:Broker", number: units, cost },
  ]);

const base = {
  window: null,
  inScope: () => true,
  roots: ROOTS,
  start: null as string | null,
  end: null as string | null,
};

describe("resolveGainsBounds", () => {
  it("passes open bounds through", () => {
    expect(resolveGainsBounds(undefined, undefined)).toEqual({
      start: null,
      end: null,
    });
    expect(resolveGainsBounds("2024-01-01", "2024-12-31")).toEqual({
      start: "2024-01-01",
      end: "2024-12-31",
    });
  });

  it.each([
    ["0001-01-01", "0099-12-31"],
    ["0004-02-29", "0050-12-31"],
    ["0050-01-01", "0050-12-31"],
  ])(
    "accepts valid Beancount calendar dates in years 0001-0099 (%s..%s) (w31-routine/060)",
    (fromDate, toDate) => {
      expect(resolveGainsBounds(fromDate, toDate)).toEqual({
        start: fromDate,
        end: toDate,
      });
      expect(resolveGainsBounds(fromDate, undefined)).toEqual({
        start: fromDate,
        end: null,
      });
      expect(resolveGainsBounds(undefined, toDate)).toEqual({
        start: null,
        end: toDate,
      });
    },
  );

  it.each([
    ["0000-01-01"],
    ["0050-02-30"],
    ["0100-02-29"],
    ["2024-13-01"],
    ["2024-02-30"],
    ["2024-1-1"],
    [""],
    ["yesterday"],
  ])("refuses a malformed bound %p", (value) => {
    expect(() => resolveGainsBounds(value, undefined)).toThrow(
      BadUserInputError,
    );
    expect(() => resolveGainsBounds(undefined, value)).toThrow(
      `Invalid to-date '${value}'. Use YYYY-MM-DD.`,
    );
  });

  it("refuses a from-date after the to-date", () => {
    expect(() => resolveGainsBounds("2024-06-01", "2024-01-01")).toThrow(
      "from-date '2024-06-01' is after to-date '2024-01-01'.",
    );
    expect(() => resolveGainsBounds("0099-06-01", "0050-01-01")).toThrow(
      "from-date '0099-06-01' is after to-date '0050-01-01'.",
    );
  });
});

// w31-routine/648: `_refuse_window_outside_time`, by the ledger's `[begin, end)`.
describe("refuseBoundsOutsideTime", () => {
  const november = { begin: "2026-11-01", end: "2026-12-01" };

  it.each([
    ["no bounds", { start: null, end: null }],
    ["bounds inside", { start: "2026-11-10", end: "2026-11-20" }],
    ["bounds around", { start: "2026-10-01", end: "2027-01-31" }],
    ["a from-date on the last day", { start: "2026-11-30", end: null }],
    ["a to-date on the first day", { start: null, end: "2026-11-01" }],
  ])("lets %s through", (_, bounds) => {
    expect(() => refuseBoundsOutsideTime(november, bounds)).not.toThrow();
  });

  it("refuses a to-date before the first day, then a from-date on the end", () => {
    expect(() =>
      refuseBoundsOutsideTime(november, { start: null, end: "2026-10-31" }),
    ).toThrow(
      new BadUserInputError(
        "to-date '2026-10-31' is before the time period 2026-11-01 through 2026-11-30.",
      ),
    );
    expect(() =>
      refuseBoundsOutsideTime(november, { start: "2026-12-01", end: null }),
    ).toThrow(
      "from-date '2026-12-01' is after the time period 2026-11-01 through 2026-11-30.",
    );
  });

  it.each([
    [
      "a year before 0100",
      { begin: "0050-01-01", end: "0051-01-01" },
      "0050-01-01 through 0050-12-31",
    ],
    [
      "a leap February",
      { begin: "2028-02-01", end: "2028-03-01" },
      "2028-02-01 through 2028-02-29",
    ],
    [
      "the year 9999, whose end Fava saturates",
      { begin: "9999-01-01", end: "9999-12-31" },
      "9999-01-01 through 9999-12-30",
    ],
  ])("states %s by its last day", (_, period, stated) => {
    expect(() =>
      refuseBoundsOutsideTime(period, { start: null, end: "0001-01-01" }),
    ).toThrow(`to-date '0001-01-01' is before the time period ${stated}.`);
  });
});

describe("composeGains", () => {
  const cost = { number: "100.00", currency: "USD", date: "2023-01-10" };
  const price = { number: "150.00", currency: "USD" };
  const sale = txn("2024-03-15", [
    { account: "Assets:Broker", number: "-10", cost, price },
    { account: "Assets:Checking", number: "1500.00" },
  ]);

  it("closes one lot per reducing posting with cost and price", () => {
    const result = composeGains({
      ...base,
      transactions: [sale, buy("10", cost)],
    });
    expect(result.rows).toEqual([
      {
        account: "Assets:Broker",
        commodity: "HOOL",
        acquired: "2023-01-10",
        label: null,
        sold: "2024-03-15",
        held_days: 430,
        long_held: true,
        quantity: { number: "10", currency: "HOOL" },
        proceeds: { number: "1500", currency: "USD" },
        basis: { number: "1000", currency: "USD" },
        gain: { number: "500", currency: "USD" },
      },
    ]);
    expect(result.totals).toEqual({
      one_year_or_less: {},
      more_than_one_year: { USD: "500" },
      holding_unknown: {},
    });
  });

  it("skips buys, costless lots, and priceless movements", () => {
    const bought = txn("2024-01-01", [
      {
        account: "Assets:Broker",
        number: "10",
        cost: { number: "100.00", currency: "USD", date: "2024-01-01" },
        price: { number: "100.00", currency: "USD" },
      },
    ]);
    const transfer = txn("2024-02-01", [
      {
        account: "Assets:Broker",
        number: "-5",
        cost: { number: "100.00", currency: "USD", date: "2024-01-01" },
      },
      { account: "Assets:IRA", number: "5" },
    ]);
    const cash = txn("2024-03-01", [
      { account: "Assets:Checking", number: "-50.00" },
    ]);
    const result = composeGains({
      ...base,
      transactions: [cash, transfer, bought],
    });
    expect(result.rows).toEqual([]);
    expect(result.totals).toEqual({
      one_year_or_less: {},
      more_than_one_year: {},
      holding_unknown: {},
    });
  });

  it("bounds sales inclusively and filters the posting account", () => {
    const early = txn("2024-01-31", [
      { account: "Assets:Broker", number: "-1", cost, price },
    ]);
    const late = txn("2024-02-01", [
      { account: "Assets:Broker", number: "-1", cost, price },
    ]);
    const bounded = composeGains({
      ...base,
      transactions: [late, early, buy("2", cost)],
      start: "2024-02-01",
      end: "2024-02-01",
    });
    expect(bounded.rows.map((row) => [row.sold, row.quantity.number])).toEqual([
      ["2024-02-01", "1"],
    ]);

    const filtered = composeGains({
      ...base,
      transactions: [sale, buy("10", cost)],
      inScope: (name) => name === "Assets:IRA",
    });
    expect(filtered.rows).toEqual([]);
  });

  it("buckets short, long, and unknown holdings without crossing currencies", () => {
    const usd = { number: "100.00", currency: "USD", date: "2024-01-01" };
    const eur = { number: "50.00", currency: "EUR", date: "" };
    const shortHeld = txn("2024-06-01", [
      {
        account: "Assets:Broker",
        number: "-1",
        cost: usd,
        price: { number: "90.00", currency: "USD" },
      },
    ]);
    const unknown = txn("2024-07-01", [
      {
        account: "Assets:Broker",
        number: "-2",
        cost: eur,
        price: { number: "60.00", currency: "EUR" },
      },
    ]);
    const result = composeGains({
      ...base,
      transactions: [unknown, shortHeld, buy("1", usd), buy("2", eur)],
    });
    expect(result.rows[0]!.long_held).toBe(false);
    expect(result.rows[1]).toMatchObject({ held_days: null, long_held: null });
    expect(result.totals).toEqual({
      one_year_or_less: { USD: "-10" },
      more_than_one_year: {},
      holding_unknown: { EUR: "20" },
    });
  });

  it("calls a lot long only after a calendar year, across 29 February", () => {
    // Each lot is held exactly one year, or one day past it; the 366-day
    // holdings span a leap day (w1/249).
    const lot = (acquired: string) => ({
      number: "100.00",
      currency: "USD",
      date: acquired,
    });
    const sell = (sold: string, acquired: string) =>
      txn(sold, [
        {
          account: "Assets:Broker",
          number: "-1",
          cost: lot(acquired),
          price: { number: "110.00", currency: "USD" },
        },
      ]);
    const result = composeGains({
      ...base,
      transactions: [
        sell("2025-03-01", "2024-02-29"),
        sell("2025-02-28", "2024-02-29"),
        sell("2024-03-01", "2023-03-01"),
        sell("2023-03-01", "2022-03-01"),
        buy("2", lot("2024-02-29")),
        buy("1", lot("2023-03-01")),
        buy("1", lot("2022-03-01")),
      ],
    });
    expect(result.rows.map((row) => [row.held_days, row.long_held])).toEqual([
      [365, false],
      [366, false],
      [365, false],
      [366, true],
    ]);
    expect(result.totals).toEqual({
      one_year_or_less: { USD: "30" },
      more_than_one_year: { USD: "10" },
      holding_unknown: {},
    });
  });

  it("calls a lot bought and sold within year 9999 short, as bea does (w31-routine/478)", () => {
    // Its anniversary is in year 10000, which as ISO text sorts before 9999.
    // The rows and totals are `bea report capital-gains` on the same lots.
    const lot = (acquired: string) => ({
      number: "100.00",
      currency: "USD",
      date: acquired,
    });
    const sell = (sold: string, acquired: string, commodity: string) =>
      txn(sold, [
        {
          account: "Assets:Broker",
          number: "-10",
          currency: commodity,
          cost: lot(acquired),
          price: { number: "110.00", currency: "USD" },
        },
      ]);
    const buyOf = (commodity: string, acquired: string) =>
      txn(acquired, [
        {
          account: "Assets:Broker",
          number: "10",
          currency: commodity,
          cost: lot(acquired),
        },
      ]);
    const result = composeGains({
      ...base,
      transactions: [
        sell("9999-12-30", "9998-12-29", "QAX"),
        sell("9999-12-30", "9998-12-30", "QAZ"),
        sell("9999-06-01", "9999-01-02", "QAY"),
        buyOf("QAY", "9999-01-02"),
        buyOf("QAZ", "9998-12-30"),
        buyOf("QAX", "9998-12-29"),
        sell("2026-06-01", "2026-01-02", "QAC"),
        buyOf("QAC", "2026-01-02"),
      ],
    });
    expect(
      result.rows.map((row) => [row.commodity, row.held_days, row.long_held]),
    ).toEqual([
      ["QAC", 150, false],
      ["QAY", 150, false],
      ["QAZ", 365, false],
      ["QAX", 366, true],
    ]);
    expect(result.totals).toEqual({
      one_year_or_less: { USD: "300" },
      more_than_one_year: { USD: "100" },
      holding_unknown: {},
    });
  });

  it("orders oldest sale first", () => {
    const first = txn("2024-01-01", [
      { account: "Assets:Broker", number: "-1", cost, price },
    ]);
    const second = txn("2024-02-01", [
      { account: "Assets:Broker", number: "-1", cost, price },
    ]);
    const result = composeGains({
      ...base,
      transactions: [second, first, buy("2", cost)],
    });
    expect(result.rows.map((row) => row.sold)).toEqual([
      "2024-01-01",
      "2024-02-01",
    ]);
  });

  it("computes held_days and long_held for early-year lots (0050->0051) (w31-routine/060)", () => {
    const earlyCost = { number: "100.00", currency: "USD", date: "0050-01-10" };
    const earlySale = txn("0051-03-15", [
      { account: "Assets:Broker", number: "-5", cost: earlyCost, price },
    ]);
    const bounds = resolveGainsBounds("0050-01-01", "0051-12-31");
    const result = composeGains({
      ...base,
      ...bounds,
      transactions: [earlySale, buy("5", earlyCost)],
    });
    expect(result.rows).toEqual([
      {
        account: "Assets:Broker",
        commodity: "HOOL",
        acquired: "0050-01-10",
        label: null,
        sold: "0051-03-15",
        held_days: 429,
        long_held: true,
        quantity: { number: "5", currency: "HOOL" },
        proceeds: { number: "750", currency: "USD" },
        basis: { number: "500", currency: "USD" },
        gain: { number: "250", currency: "USD" },
      },
    ]);
    expect(result.totals).toEqual({
      one_year_or_less: {},
      more_than_one_year: { USD: "250" },
      holding_unknown: {},
    });
  });

  describe("reductions in either direction (w1/307)", () => {
    // The journal rows the ledger answers for w1/307's repro: a short
    // opened at 100 USD in a NONE-booked account, one unit covered.
    const lot = { number: "100", currency: "USD", date: "2026-01-02" };
    const openShort = txn("2026-01-02", [
      {
        account: "Assets:Broker",
        number: "-2",
        cost: lot,
        price: { number: "100", currency: "USD" },
      },
      { account: "Assets:Cash", number: "200", currency: "USD" },
    ]);
    const cover = (at: string) =>
      txn("2026-01-05", [
        {
          account: "Assets:Broker",
          number: "1",
          cost: lot,
          price: { number: at, currency: "USD" },
        },
        { account: "Assets:Cash", number: `-${at}`, currency: "USD" },
      ]);

    it.each([
      ["80", "20"],
      ["120", "-20"],
    ])(
      "reports a cover at %s USD as the one sale, gaining %s USD",
      (at, gain) => {
        const result = composeGains({
          ...base,
          transactions: [cover(at), openShort],
        });
        expect(result.rows).toEqual([
          {
            account: "Assets:Broker",
            commodity: "HOOL",
            acquired: "2026-01-02",
            label: null,
            sold: "2026-01-05",
            held_days: 3,
            long_held: false,
            quantity: { number: "1", currency: "HOOL" },
            proceeds: { number: "100", currency: "USD" },
            basis: { number: at, currency: "USD" },
            gain: { number: gain, currency: "USD" },
          },
        ]);
        expect(result.totals.one_year_or_less).toEqual({ USD: gain });
      },
    );

    it("realizes nothing when a short opens", () => {
      const result = composeGains({ ...base, transactions: [openShort] });
      expect(result.rows).toEqual([]);
      expect(result.totals.one_year_or_less).toEqual({});
    });

    it("reports a costed payable's settlements as their exchange loss", () => {
      const payable = { number: "1.20", currency: "USD", date: "2024-01-02" };
      const pay = (date: string, units: string, rate: string) =>
        txn(date, [
          {
            account: "Liabilities:Payable",
            number: units,
            currency: "EUR",
            cost: payable,
            price: { number: rate, currency: "USD" },
          },
        ]);
      const invoice = txn("2024-01-02", [
        {
          account: "Liabilities:Payable",
          number: "-100",
          currency: "EUR",
          cost: payable,
        },
      ]);
      const result = composeGains({
        ...base,
        // `@@ 52 USD` on 40 EUR reaches the journal as 1.3 per unit.
        transactions: [
          pay("2024-01-04", "40", "1.3"),
          pay("2024-01-03", "60", "1.25"),
          invoice,
        ],
      });
      expect(
        result.rows.map((row) => [
          row.quantity.number,
          row.proceeds.number,
          row.basis.number,
          row.gain.number,
        ]),
      ).toEqual([
        ["60", "72", "75", "-3"],
        ["40", "48", "52", "-4"],
      ]);
      expect(result.totals.one_year_or_less).toEqual({ USD: "-7" });
    });

    it("follows lots opened before the window, which narrows only the rows", () => {
      const result = composeGains({
        ...base,
        transactions: [cover("80"), openShort],
        window: new Set([cover("80").entry_hash]),
      });
      expect(result.rows.map((row) => [row.sold, row.gain.number])).toEqual([
        ["2026-01-05", "20"],
      ]);

      const before = composeGains({
        ...base,
        transactions: [cover("80"), openShort],
        window: new Set([openShort.entry_hash]),
      });
      expect(before.rows).toEqual([]);
    });

    it("closes no more than the lot held", () => {
      // A NONE-booked account sums a lot past zero: one unit held, three
      // sold, so one closes and the rest opens a short.
      const result = composeGains({
        ...base,
        transactions: [
          txn("2026-01-09", [
            {
              account: "Assets:Broker",
              number: "-3",
              cost: lot,
              price: { number: "110", currency: "USD" },
            },
          ]),
          buy("1", lot),
        ],
      });
      expect(
        result.rows.map((row) => [row.quantity.number, row.gain.number]),
      ).toEqual([["1", "10"]]);
    });

    it("keys a lot by its cost's value, not its spelling", () => {
      const result = composeGains({
        ...base,
        transactions: [
          txn("2026-01-09", [
            {
              account: "Assets:Broker",
              number: "-1",
              cost: { ...lot, number: "100.00" },
              price: { number: "110", currency: "USD" },
            },
          ]),
          buy("1", lot),
        ],
      });
      expect(result.rows.map((row) => row.gain.number)).toEqual(["10"]);
    });

    it("moves no lot for a transaction the engine could not book", () => {
      const unbooked = txn(
        "2026-01-09",
        [
          {
            account: "Assets:Broker",
            number: "-1",
            cost: lot,
            price: { number: "110", currency: "USD" },
          },
        ],
        { not_booked: true },
      );
      const result = composeGains({
        ...base,
        transactions: [unbooked, buy("1", lot)],
      });
      expect(result.rows).toEqual([]);
    });

    it("reports no sale priced in another currency than its cost", () => {
      const result = composeGains({
        ...base,
        transactions: [
          txn("2026-01-09", [
            {
              account: "Assets:Broker",
              number: "-1",
              cost: lot,
              price: { number: "110", currency: "EUR" },
            },
          ]),
          buy("1", lot),
        ],
      });
      expect(result.rows).toEqual([]);
    });
  });

  describe("reductions without a price (w1/308)", () => {
    const lot = { number: "150.00", currency: "USD", date: "2024-01-10" };
    const leg = (account: string, number: string, currency = "USD") => ({
      account,
      number,
      currency,
    });
    // The note's repro: a buy, an own-account transfer, a priced sale and
    // a sale to cash written without `@`, whose 150 USD gain was booked.
    const repro = [
      txn("2024-03-11", [
        { account: "Assets:Broker", number: "-5", currency: "AAPL", cost: lot },
        leg("Assets:Bank", "900.00"),
        leg("Income:Gains", "-150.00"),
      ]),
      txn("2024-03-10", [
        {
          account: "Assets:Broker",
          number: "-3",
          currency: "AAPL",
          cost: lot,
          price: { number: "170.00", currency: "USD" },
        },
        leg("Assets:Bank", "510.00"),
        leg("Income:Gains", "-60.00"),
      ]),
      txn("2024-02-01", [
        { account: "Assets:Broker", number: "-2", currency: "AAPL", cost: lot },
        { account: "Assets:Broker2", number: "2", currency: "AAPL", cost: lot },
      ]),
      txn("2024-01-10", [
        { account: "Assets:Broker", number: "10", currency: "AAPL", cost: lot },
        leg("Assets:Bank", "-1500.00"),
      ]),
    ];
    const UNPRICED = {
      date: "2024-03-11",
      entry_hash: "h-2024-03-11",
      account: "Assets:Broker",
      commodity: "AAPL",
      acquired: "2024-01-10",
      label: null,
      quantity: { number: "5", currency: "AAPL" },
      cost: { number: "150", currency: "USD" },
    };

    it("lists a sale without a price instead of dropping it, and keeps the priced total", () => {
      const result = composeGains({ ...base, transactions: repro });
      expect(result.rows.map((row) => [row.sold, row.gain])).toEqual([
        ["2024-03-10", { number: "60", currency: "USD" }],
      ]);
      expect(result.totals.one_year_or_less).toEqual({ USD: "60" });
      // The transfer takes AAPL back in within its transaction: not listed.
      expect(result.unpriced_reductions).toEqual([UNPRICED]);
    });

    it("lists it when it is the only reduction, so the report is not just empty", () => {
      const result = composeGains({
        ...base,
        transactions: repro,
        start: "2024-03-11",
      });
      expect(result.rows).toEqual([]);
      expect(result.unpriced_reductions).toEqual([UNPRICED]);
    });

    it("lists no split, which takes the commodity back in at a new cost", () => {
      const old = { number: "100", currency: "USD", date: "2024-01-02" };
      const result = composeGains({
        ...base,
        transactions: [
          txn("2024-02-01", [
            {
              account: "Assets:Broker",
              number: "-5",
              currency: "X",
              cost: old,
            },
            {
              account: "Assets:Broker",
              number: "10",
              currency: "X",
              cost: { number: "50", currency: "USD", date: "2024-01-02" },
            },
          ]),
          txn("2024-01-02", [
            { account: "Assets:Broker", number: "5", currency: "X", cost: old },
            leg("Assets:Bank", "-500"),
          ]),
        ],
      });
      expect(result.rows).toEqual([]);
      expect(result.unpriced_reductions).toEqual([]);
    });

    describe("a ticker change or a stock-for-stock merger (w1/634)", () => {
      // The CLI's w1/633: a corporate action that swaps one commodity for
      // another and carries the basis over. Every posting is a lot held at
      // cost, so the transaction balances lot for lot and books no gain.
      const bought = { number: "100.00", currency: "USD", date: "2025-01-02" };
      const opening = txn("2025-01-02", [
        {
          account: "Assets:Broker",
          number: "10",
          currency: "OLDCO",
          cost: bought,
        },
        leg("Assets:Cash", "-1000.00"),
      ]);
      const exchange = (
        ...postings: Parameters<typeof txn>[1]
      ): ReturnType<typeof composeGains> =>
        composeGains({
          ...base,
          transactions: [txn("2025-08-01", postings), opening],
        });
      const oldco = (number: string) => ({
        account: "Assets:Broker",
        number,
        currency: "OLDCO",
        cost: bought,
      });
      const newco = (number: string, per: string) => ({
        account: "Assets:Broker",
        number,
        currency: "NEWCO",
        cost: { number: per, currency: "USD", date: "2025-01-02" },
      });

      it.each([
        ["a stock-for-stock merger", [oldco("-10"), newco("5", "200.00")]],
        ["a ticker change", [oldco("-4"), newco("4", "100.00")]],
      ])("lists nothing for %s", (_, postings) => {
        const result = exchange(...postings);
        expect(result.rows).toEqual([]);
        expect(result.unpriced_reductions).toEqual([]);
      });

      it.each([
        [
          "a merger paid partly in cash",
          [oldco("-10"), newco("4", "200.00"), leg("Assets:Cash", "200.00")],
        ],
        [
          "a fee leg",
          [oldco("-10"), newco("5", "199.00"), leg("Expenses:Fees", "5.00")],
        ],
        [
          "a gains leg",
          [oldco("-10"), newco("5", "210.00"), leg("Income:Gains", "-50.00")],
        ],
        [
          "a lot whose cost has no number",
          [
            oldco("-10"),
            { ...newco("5", "200.00"), cost: { ...bought, number: "" } },
          ],
        ],
      ])("still lists a reduction beside %s", (_, postings) => {
        const result = exchange(...postings);
        expect(result.rows).toEqual([]);
        expect(result.unpriced_reductions).toEqual([
          {
            date: "2025-08-01",
            entry_hash: "h-2025-08-01",
            account: "Assets:Broker",
            commodity: "OLDCO",
            acquired: "2025-01-02",
            label: null,
            quantity: { number: "10", currency: "OLDCO" },
            cost: { number: "100", currency: "USD" },
          },
        ]);
      });

      it("keeps a priced reduction a row, even in an exchange", () => {
        const result = exchange(
          { ...oldco("-10"), price: { number: "120.00", currency: "USD" } },
          newco("5", "200.00"),
        );
        expect(result.rows.map((row) => row.gain)).toEqual([
          { number: "200", currency: "USD" },
        ]);
        expect(result.unpriced_reductions).toEqual([]);
      });
    });

    it("lists a short cover written without a price", () => {
      const short = { number: "60", currency: "USD", date: "2024-03-01" };
      const result = composeGains({
        ...base,
        transactions: [
          txn("2024-03-05", [
            {
              account: "Assets:Short",
              number: "2",
              currency: "X",
              cost: short,
            },
            leg("Assets:Bank", "-100"),
            leg("Income:Gains", "-20"),
          ]),
          txn("2024-03-01", [
            {
              account: "Assets:Short",
              number: "-2",
              currency: "X",
              cost: short,
            },
            leg("Assets:Bank", "120"),
          ]),
        ],
      });
      expect(result.rows).toEqual([]);
      expect(result.unpriced_reductions).toEqual([
        {
          date: "2024-03-05",
          entry_hash: "h-2024-03-05",
          account: "Assets:Short",
          commodity: "X",
          acquired: "2024-03-01",
          label: null,
          quantity: { number: "2", currency: "X" },
          cost: { number: "60", currency: "USD" },
        },
      ]);
    });

    it.each([
      ["a to-date before it", { end: "2024-03-10" }],
      ["a window without it", { window: new Set(["h-2024-03-10"]) }],
      [
        "another account",
        { inScope: (name: string) => name === "Assets:Broker2" },
      ],
    ])("narrows the list like the rows under %s", (_, narrowing) => {
      const result = composeGains({
        ...base,
        ...narrowing,
        transactions: repro,
      });
      expect(result.unpriced_reductions).toEqual([]);
    });
  });

  describe("a NONE sale that names a cost but no lot date (w1/323)", () => {
    // The note's repro as the ledger's journal answers it: two lots bought
    // into a NONE-booked account, then `-5 ABC {100 USD} @ 200 USD`, whose
    // cost names no lot date (dated on the sale's day, as Beancount's loader
    // and the ledger service since w31-routine/260 book it; `""` before). Neither
    // shape is a held lot's key.
    const lot = (number: string, date: string, label?: string) => ({
      number,
      currency: "USD",
      date,
      ...(label === undefined ? {} : { label }),
    });
    const bought = (number: string, date: string, label?: string) =>
      txn(date, [
        {
          account: "Assets:Broker",
          number: "10",
          currency: "ABC",
          cost: lot(number, date, label),
        },
        { account: "Assets:Cash", number: `-${Number(number) * 10}` },
      ]);
    const sell = (
      date: string,
      quantity: string,
      cost: { number: string; currency: string; date: string },
      price: string | null = "200",
    ) =>
      txn(date, [
        {
          account: "Assets:Broker",
          number: `-${quantity}`,
          currency: "ABC",
          cost,
          price: price === null ? null : { number: price, currency: "USD" },
        },
        { account: "Assets:Cash", number: `${Number(quantity) * 200}` },
        { account: "Income:Gains", number: "0" },
      ]);
    const lots = [bought("150", "2025-03-10"), bought("100", "2025-01-10")];
    const row = (fields: Record<string, unknown>) => ({
      account: "Assets:Broker",
      commodity: "ABC",
      sold: "2026-02-01",
      quantity: { number: "5", currency: "ABC" },
      proceeds: { number: "1000", currency: "USD" },
      ...fields,
    });

    it.each([
      [
        "no lot date, as the hosted engine answered it before w31-routine/260",
        "",
      ],
      [
        "the sale's own date, as Beancount's loader and the hosted engine book it",
        "2026-02-01",
      ],
      ["the lot's date, the dated control", "2025-01-10"],
    ])("reports the named lot for a cost dated with %s", (_, date) => {
      const result = composeGains({
        ...base,
        transactions: [sell("2026-02-01", "5", lot("100", date)), ...lots],
      });
      expect(result.rows).toEqual([
        row({
          acquired: "2025-01-10",
          label: null,
          held_days: 387,
          long_held: true,
          basis: { number: "500", currency: "USD" },
          gain: { number: "500", currency: "USD" },
        }),
      ]);
      expect(result.totals).toEqual({
        one_year_or_less: {},
        more_than_one_year: { USD: "500" },
        holding_unknown: {},
      });
    });

    it("leaves the holding unknown for a sale at an average cost", () => {
      const result = composeGains({
        ...base,
        transactions: [sell("2026-02-01", "5", lot("125", "")), ...lots],
      });
      expect(result.rows).toEqual([
        row({
          acquired: null,
          label: null,
          held_days: null,
          long_held: null,
          basis: { number: "625", currency: "USD" },
          gain: { number: "375", currency: "USD" },
        }),
      ]);
      expect(result.totals.holding_unknown).toEqual({ USD: "375" });
    });

    it("closes the net holding, and no more, sale by sale", () => {
      // The second same-day sale shares the first's key, a lot on its own
      // side; the third outruns the 10 ABC left; the fourth finds the
      // account already short.
      const result = composeGains({
        ...base,
        transactions: [
          sell("2026-03-02", "5", lot("100", "")),
          sell("2026-03-01", "15", lot("150", "")),
          sell("2026-02-01", "5", lot("100", "")),
          sell("2026-02-01", "5", lot("100", "")),
          ...lots,
        ],
      });
      expect(
        result.rows.map((r) => [
          r.acquired,
          r.sold,
          r.quantity.number,
          r.gain.number,
        ]),
      ).toEqual([
        ["2025-01-10", "2026-02-01", "5", "500"],
        ["2025-01-10", "2026-02-01", "5", "500"],
        ["2025-03-10", "2026-03-01", "10", "500"],
      ]);
    });

    it("covers a short the cover names by cost alone", () => {
      const result = composeGains({
        ...base,
        transactions: [
          txn("2026-01-20", [
            {
              account: "Assets:Broker",
              number: "1",
              cost: lot("100", ""),
              price: { number: "80", currency: "USD" },
            },
          ]),
          txn("2026-01-02", [
            {
              account: "Assets:Broker",
              number: "-2",
              cost: lot("100", "2026-01-02"),
              price: { number: "100", currency: "USD" },
            },
          ]),
        ],
      });
      expect(result.rows).toEqual([
        {
          account: "Assets:Broker",
          commodity: "HOOL",
          acquired: "2026-01-02",
          label: null,
          sold: "2026-01-20",
          held_days: 18,
          long_held: false,
          quantity: { number: "1", currency: "HOOL" },
          proceeds: { number: "100", currency: "USD" },
          basis: { number: "80", currency: "USD" },
          gain: { number: "20", currency: "USD" },
        },
      ]);
    });

    it("names an unpriced sale instead of dropping it", () => {
      const result = composeGains({
        ...base,
        transactions: [sell("2026-02-01", "5", lot("100", ""), null), ...lots],
      });
      expect(result.rows).toEqual([]);
      expect(result.unpriced_reductions).toEqual([
        {
          date: "2026-02-01",
          entry_hash: "h-2026-02-01",
          account: "Assets:Broker",
          commodity: "ABC",
          acquired: "2025-01-10",
          label: null,
          quantity: { number: "5", currency: "ABC" },
          cost: { number: "100", currency: "USD" },
        },
      ]);
    });

    it.each([
      ["names a lot's label", "b", "2025-06-10", "b"],
      ["matches two lots", undefined, null, null],
    ])("dates and labels a sale whose cost %s", (_, label, acquired, named) => {
      const labelled = [
        bought("100", "2025-06-10", "b"),
        bought("100", "2025-01-10", "a"),
      ];
      const result = composeGains({
        ...base,
        transactions: [
          sell("2026-01-05", "5", lot("100", "", label)),
          ...labelled,
        ],
      });
      expect(
        result.rows.map((r) => [r.acquired, r.label, r.gain.number]),
      ).toEqual([[acquired, named, "500"]]);
    });
  });

  describe("lot labels (w1/408)", () => {
    // w1/407's repro as the ledger's journal answers it: two grants vested
    // the same day at the same cost, told apart only by their labels, and
    // one sale from each. Every booked posting carries its lot's label.
    const grant = (label: string | null) => ({
      number: "100.00",
      currency: "USD",
      date: "2024-02-01",
      label,
    });
    const price = { number: "120.00", currency: "USD" };
    const vest = (label: string) =>
      txn("2024-02-01", [
        { account: "Assets:Broker", number: "2", cost: grant(label) },
        { account: "Income:Comp", number: "-200.00", currency: "USD" },
      ]);
    const row = (label: string | null) => ({
      account: "Assets:Broker",
      commodity: "HOOL",
      acquired: "2024-02-01",
      label,
      sold: "2024-03-01",
      held_days: 29,
      long_held: false,
      quantity: { number: "1", currency: "HOOL" },
      proceeds: { number: "120", currency: "USD" },
      basis: { number: "100", currency: "USD" },
      gain: { number: "20", currency: "USD" },
    });

    it("names each grant's label on its row", () => {
      const result = composeGains({
        ...base,
        transactions: [
          txn("2024-03-01", [
            {
              account: "Assets:Broker",
              number: "-1",
              cost: grant("grant-1"),
              price,
            },
            {
              account: "Assets:Broker",
              number: "-1",
              cost: grant("grant-2"),
              price,
            },
            { account: "Assets:Cash", number: "240.00", currency: "USD" },
            { account: "Income:Gains", number: "-40.00", currency: "USD" },
          ]),
          vest("grant-2"),
          vest("grant-1"),
        ],
      });
      expect(result.rows).toEqual([row("grant-1"), row("grant-2")]);
      expect(result.totals.one_year_or_less).toEqual({ USD: "40" });
    });

    it("answers null for a lot without a label", () => {
      const result = composeGains({
        ...base,
        transactions: [
          txn("2024-03-01", [
            {
              account: "Assets:Broker",
              number: "-1",
              cost: grant(null),
              price,
            },
            { account: "Assets:Cash", number: "120.00", currency: "USD" },
          ]),
          txn("2024-02-01", [
            { account: "Assets:Broker", number: "2", cost: grant(null) },
          ]),
        ],
      });
      expect(result.rows).toEqual([row(null)]);
    });

    it("names the label on a reduction without a price", () => {
      const result = composeGains({
        ...base,
        transactions: [
          txn("2024-03-02", [
            { account: "Assets:Broker", number: "-1", cost: grant("grant-1") },
            { account: "Assets:Cash", number: "110.00", currency: "USD" },
            { account: "Income:Gains", number: "-10.00", currency: "USD" },
          ]),
          vest("grant-2"),
          vest("grant-1"),
        ],
      });
      expect(result.rows).toEqual([]);
      expect(result.unpriced_reductions).toEqual([
        {
          date: "2024-03-02",
          entry_hash: "h-2024-03-02",
          account: "Assets:Broker",
          commodity: "HOOL",
          acquired: "2024-02-01",
          label: "grant-1",
          quantity: { number: "1", currency: "HOOL" },
          cost: { number: "100", currency: "USD" },
        },
      ]);
    });

    it("gives a NONE sale by cost alone the label of the one lot it names", () => {
      // The CLI's NONE_BOOKED repro: the sale names only `{100.00 USD}`,
      // which only the labelled grant matches; the 90 USD lot does not.
      const result = composeGains({
        ...base,
        transactions: [
          txn("2024-03-01", [
            {
              account: "Assets:Broker",
              number: "-1",
              cost: {
                number: "100.00",
                currency: "USD",
                date: "",
                label: null,
              },
              price,
            },
            { account: "Assets:Cash", number: "120.00", currency: "USD" },
            { account: "Income:Gains", number: "-20.00", currency: "USD" },
          ]),
          txn("2024-02-01", [
            {
              account: "Assets:Broker",
              number: "2",
              cost: { ...grant(null), number: "90.00" },
            },
          ]),
          vest("grant-1"),
        ],
      });
      expect(result.rows).toEqual([row("grant-1")]);
    });
  });

  describe("a sale priced with a `@@` total (w31-routine/264)", () => {
    // The journal carries a `@@` total only as the total over the posting's
    // units: the engine's 29-digit quotient for a sale of one lot, stock's
    // 28-digit one on each lot of a split sale (w31-routine/206), and stock's on
    // one lot too once the journal divides as stock does (w31-routine/265).
    const ENGINE_5_OVER_0_333 = "15.015015015015015015015015015";
    const STOCK_5_OVER_0_333 = "15.01501501501501501501501502";
    const STOCK_10_OVER_0_666 = STOCK_5_OVER_0_333;
    const lotA = { number: "100", currency: "USD", date: "2024-01-03" };
    const lotB = { number: "100", currency: "USD", date: "2024-01-04" };
    const sell = (
      date: string,
      legs: { number: string; cost: typeof lotA; price: string }[],
      account = "Assets:Broker",
    ) =>
      txn(date, [
        ...legs.map((leg) => ({
          account,
          number: leg.number,
          cost: leg.cost,
          price: { number: leg.price, currency: "USD" },
        })),
        { account: "Assets:Cash", number: "5.00", currency: "USD" },
      ]);
    const figures = (result: ReturnType<typeof composeGains>) =>
      result.rows.map((row) => [
        row.quantity.number,
        row.proceeds.number,
        row.basis.number,
        row.gain.number,
      ]);

    it.each([
      ["the engine's 29-digit quotient", ENGINE_5_OVER_0_333],
      ["stock's 28-digit quotient", STOCK_5_OVER_0_333],
    ])(
      "reads a one-lot sale's proceeds as the written total, from %s",
      (_, price) => {
        const result = composeGains({
          ...base,
          transactions: [
            sell("2024-06-01", [{ number: "-0.333", cost: lotA, price }]),
            buy("0.333", lotA),
          ],
        });
        expect(figures(result)).toEqual([["0.333", "5", "33.3", "-28.3"]]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "-28.3" });
      },
    );

    it("gives each lot of a split sale its share of the total", () => {
      const result = composeGains({
        ...base,
        transactions: [
          sell("2024-06-02", [
            { number: "-0.333", cost: lotA, price: STOCK_10_OVER_0_666 },
            { number: "-0.333", cost: lotB, price: STOCK_10_OVER_0_666 },
          ]),
          buy("0.333", lotB),
          buy("0.333", lotA),
        ],
      });
      expect(figures(result)).toEqual([
        ["0.333", "5", "33.3", "-28.3"],
        ["0.333", "5", "33.3", "-28.3"],
      ]);
      expect(result.totals.one_year_or_less).toEqual({ USD: "-56.6" });
    });

    it("shares a total the units do not divide by quantity without its written places", () => {
      // `-3 QAAAB {} @@ 70.00 USD` over a 2-unit lot at 10 and a 1-unit lot
      // at 12, with no source text to read the total's places from: each
      // lot takes `total × quantity ÷ units` in Python's context (w1/614
      // splits it when the source is read).
      const ten = { number: "10", currency: "USD", date: "2024-01-05" };
      const twelve = { number: "12", currency: "USD", date: "2024-01-06" };
      const price = "23.33333333333333333333333333";
      const result = composeGains({
        ...base,
        transactions: [
          sell("2024-06-03", [
            { number: "-2", cost: ten, price },
            { number: "-1", cost: twelve, price },
          ]),
          buy("1", twelve),
          buy("2", ten),
        ],
      });
      expect(figures(result)).toEqual([
        [
          "2",
          "46.66666666666666666666666667",
          "20",
          "26.66666666666666666666666667",
        ],
        [
          "1",
          "23.33333333333333333333333333",
          "12",
          "11.33333333333333333333333333",
        ],
      ]);
      expect(result.totals.one_year_or_less).toEqual({ USD: "38" });
    });

    it("rounds each gain and the running total to 28 digits, as `bea` does", () => {
      // The same sale over a 2-unit lot at 1000: the exact gain on that lot
      // runs to 31 digits and the exact total to 30, where Python's context
      // rounds `-1953.33…333` and `-1942.000…`.
      const thousand = { number: "1000", currency: "USD", date: "2024-01-05" };
      const twelve = { number: "12", currency: "USD", date: "2024-01-06" };
      const price = "23.33333333333333333333333333";
      const result = composeGains({
        ...base,
        transactions: [
          sell("2024-06-03", [
            { number: "-2", cost: thousand, price },
            { number: "-1", cost: twelve, price },
          ]),
          buy("1", twelve),
          buy("2", thousand),
        ],
      });
      expect(result.rows.map((row) => row.gain.number)).toEqual([
        "-1953.333333333333333333333333",
        "11.33333333333333333333333333",
      ]);
      expect(result.totals.one_year_or_less).toEqual({ USD: "-1942" });
    });

    it.each([
      ["the engine's 28 decimal places", "0.0333333333333333333333333333"],
      ["stock's 28 digits", "0.03333333333333333333333333333"],
    ])("recovers a total below 0.1 per unit from %s", (_, price) => {
      const cent = { number: "0.02", currency: "USD", date: "2024-01-03" };
      const result = composeGains({
        ...base,
        transactions: [
          sell("2024-06-01", [{ number: "-3", cost: cent, price }]),
          buy("3", cent),
        ],
      });
      expect(figures(result)).toEqual([["3", "0.1", "0.06", "0.04"]]);
    });

    it("takes a cover's total as its basis", () => {
      const short = { number: "100", currency: "USD", date: "2024-01-03" };
      const result = composeGains({
        ...base,
        transactions: [
          sell("2024-06-01", [
            { number: "0.333", cost: short, price: ENGINE_5_OVER_0_333 },
          ]),
          buy("-0.333", short),
        ],
      });
      expect(figures(result)).toEqual([["0.333", "33.3", "5", "28.3"]]);
    });

    it.each([
      ["a per-unit `@` price", "15.01", "4.99833", "-28.30167"],
      ["a total the units divide", "15", "4.995", "-28.305"],
      [
        // The gain is rounded to 28 digits, as `bea` subtracts.
        "a written price a digit short of a quotient",
        "15.0150150150150150150150150",
        "4.999999999999999999999999995",
        "-28.3",
      ],
    ])("multiplies %s back as before", (_, price, proceeds, gain) => {
      const result = composeGains({
        ...base,
        transactions: [
          sell("2024-06-01", [{ number: "-0.333", cost: lotA, price }]),
          buy("0.333", lotA),
        ],
      });
      expect(figures(result)).toEqual([["0.333", proceeds, "33.3", gain]]);
    });

    describe("lots of one total the units do not divide (w1/614, the CLI's w1/613)", () => {
      // `-3 HOOL {} @@ 1000.00 USD` over three 1-unit lots at 100.00: the
      // journal carries stock's per-unit price, and the ledger books
      // `Income:Gains -700.00 USD`.
      const PRICE_1000_OVER_3 = "333.3333333333333333333333333";
      const lot = (date: string, number = "100.00") => ({
        number,
        currency: "USD",
        date,
      });
      const lots = [lot("2025-01-02"), lot("2025-01-03"), lot("2025-01-04")];
      const SALE = "h-2025-03-01";
      const sale = (number: string, price: string, account: string) =>
        txn(
          "2025-03-01",
          lots.map((cost) => ({
            account,
            number,
            cost,
            price: { number: price, currency: "USD" },
          })),
        );
      const opened = (number: string, account: string) =>
        lots.map((cost) => txn(cost.date, [{ account, number, cost }]));
      const journal = (
        number: string,
        price: string,
        account = "Assets:Broker",
      ) => [
        sale(number, price, account),
        ...opened(number.startsWith("-") ? "1" : "-1", account).reverse(),
      ];
      const source = (line: string) =>
        [
          '2025-03-01 * "sell three lots for one total" ; @@ 1 USD',
          '  memo: "@@ 2 USD"',
          `  ${line}`,
          "  Assets:Cash",
          "  Income:Gains",
        ].join("\n");
      const sum = (numbers: string[]) =>
        numbers
          .reduce((total, n) => total.plus(n), new BigNumber(0))
          .toNumber();

      it.each([
        ["1000.00 USD", ["333.33", "333.34", "333.33"]],
        ["1,000.00 USD", ["333.33", "333.34", "333.33"]],
        ["1000.00USD ; sold", ["333.33", "333.34", "333.33"]],
        ["1000 USD", ["333", "334", "333"]],
        ["1000.0 USD", ["333.3", "333.4", "333.3"]],
        // Arithmetic and a sign, as Beancount evaluates them (w31-routine/625).
        ["(500.00 + 500.00) USD", ["333.33", "333.34", "333.33"]],
        ["2000.00/2 USD", ["333.33", "333.34", "333.33"]],
        ["2000/2 USD", ["333", "334", "333"]],
        ["+1000.00 USD", ["333.33", "333.34", "333.33"]],
        ["- -(1000.00)USD", ["333.33", "333.34", "333.33"]],
        ["1,000.0 * 1.0 USD", ["333.33", "333.34", "333.33"]],
        // Rounded to 28 digits, `1000.000000000000000000000000`.
        [
          "(1000.00/7)*7 USD",
          [
            "333.333333333333333333333333",
            "333.333333333333333333333334",
            "333.333333333333333333333333",
          ],
        ],
        // `2000/2.0` is `1.00E+3`, so `quantize` rounds each share to tens.
        ["2000/2.0 USD", ["330", "340", "330"]],
      ])(
        "splits `@@ %s` by running quantity at its written places",
        (total, proceeds) => {
          const result = composeGains({
            ...base,
            transactions: journal("-1", PRICE_1000_OVER_3),
            sources: new Map([
              [SALE, source(`Assets:Broker  -3 HOOL {} @@ ${total}`)],
            ]),
          });
          const rows = result.rows.map((row) => row.proceeds.number);
          expect(rows).toEqual(proceeds);
          expect(sum(rows)).toBe(1000);
          expect(result.rows.map((row) => row.basis.number)).toEqual([
            "100",
            "100",
            "100",
          ]);
          expect(result.totals.one_year_or_less).toEqual({ USD: "700" });
        },
      );

      it("takes a cover's share as its basis", () => {
        // Three `-1 HOOL {100.00 USD}` shorts covered by
        // `3 HOOL {} @@ 10.00 USD`: the ledger books `-290.00 USD`.
        const result = composeGains({
          ...base,
          transactions: journal(
            "1",
            "3.333333333333333333333333333",
            "Liabilities:Short",
          ),
          sources: new Map([
            [SALE, source("Liabilities:Short  3 HOOL {} @@ 10.00 USD")],
          ]),
        });
        expect(figures(result)).toEqual([
          ["1", "100", "3.33", "96.67"],
          ["1", "100", "3.34", "96.66"],
          ["1", "100", "3.33", "96.67"],
        ]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "290" });
      });

      it("splits lots of different sizes by running quantity", () => {
        // `-3 QAAAB {} @@ 70.00 USD` over a 2-unit lot at 10 and a 1-unit
        // lot at 12, which books `Income:Gains -38.00`.
        const ten = { number: "10", currency: "USD", date: "2024-01-05" };
        const twelve = { number: "12", currency: "USD", date: "2024-01-06" };
        const price = "23.33333333333333333333333333";
        const result = composeGains({
          ...base,
          transactions: [
            sell("2024-06-03", [
              { number: "-2", cost: ten, price },
              { number: "-1", cost: twelve, price },
            ]),
            buy("1", twelve),
            buy("2", ten),
          ],
          sources: new Map([
            ["h-2024-06-03", source("Assets:Broker -3 HOOL {} @@ 70.00 USD")],
          ]),
        });
        expect(figures(result)).toEqual([
          ["2", "46.67", "20", "26.67"],
          ["1", "23.33", "12", "11.33"],
        ]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "38" });
      });

      it.each([
        ["no source", undefined],
        [
          "a total over a zero divisor",
          "Assets:Broker  -3 HOOL {} @@ 1000/0 USD",
        ],
        [
          "a total that is no amount",
          "Assets:Broker  -3 HOOL {} @@ (500.00 + 500.00 USD",
        ],
        ["another account's line", "Assets:Other  -3 HOOL {} @@ 1000.00 USD"],
        [
          "another commodity's line",
          "Assets:Broker  -3 HOOLX {} @@ 1000.00 USD",
        ],
        [
          "a total in another currency",
          "Assets:Broker  -3 HOOL @@ 1000.00 EUR",
        ],
      ])("shares by quantity in Python's context with %s", (_, line) => {
        const result = composeGains({
          ...base,
          transactions: journal("-1", PRICE_1000_OVER_3),
          ...(line === undefined
            ? {}
            : { sources: new Map([[SALE, source(line)]]) }),
        });
        expect(result.rows.map((row) => row.proceeds.number)).toEqual([
          PRICE_1000_OVER_3,
          PRICE_1000_OVER_3,
          PRICE_1000_OVER_3,
        ]);
      });

      it("names only the reported entries whose lots a total does not divide", () => {
        const transactions = [
          ...journal("-1", PRICE_1000_OVER_3),
          sell("2024-06-02", [
            { number: "-0.333", cost: lotA, price: STOCK_10_OVER_0_666 },
            { number: "-0.333", cost: lotB, price: STOCK_10_OVER_0_666 },
          ]),
          buy("0.333", lotB),
          buy("0.333", lotA),
        ];
        expect(unevenTotalEntries({ ...base, transactions })).toEqual([SALE]);
        expect(
          unevenTotalEntries({ ...base, transactions, end: "2025-02-28" }),
        ).toEqual([]);
        expect(
          unevenTotalEntries({ ...base, transactions, window: new Set() }),
        ).toEqual([]);
        expect(
          unevenTotalEntries({
            ...base,
            transactions,
            inScope: (name) => name === "Assets:Other",
          }),
        ).toEqual([]);
      });
    });

    describe("two `@@` lines of one account and commodity (w31-routine/624)", () => {
      // Each line books its own lots, and the journal carries their legs
      // side by side at one per-unit price, so they reach the report as one
      // run: `-3 VTI {} @@ 1000.00 USD` twice read a total of 2000, which no
      // line writes, and every lot took `333.3333333333333333333333333`.
      // The legs are the ledger service's journal for each ledger, and the
      // expected rows are `bea --json report capital-gains` on it.
      const THIRD_OF_1000 = "333.3333333333333333333333333";
      const SALE = "h-2025-06-01";
      const at = (cost: string) => ({
        number: cost,
        currency: "USD",
        date: "2025-02-01",
      });
      const bought = (account: string, lots: [string, string][]) =>
        txn(
          "2025-02-01",
          lots.map(([number, cost]) => ({
            account,
            number,
            currency: "VTI",
            cost: at(cost),
          })),
        );
      const leg = (
        account: string,
        number: string,
        cost: string,
        price: string,
      ) => ({
        account,
        number,
        currency: "VTI",
        cost: at(cost),
        price: { number: price, currency: "USD" },
      });
      const ones = (count: number, sign = "1"): [string, string][] =>
        Array.from({ length: count }, (_, index) => [
          sign,
          (100 + 10 * index).toFixed(2),
        ]);
      const source = (...lines: string[]) =>
        [
          '2025-06-01 * "sell twice at one total"',
          ...lines.map((line) => `  ${line}`),
          "  Assets:Cash",
          "  Income:Gains",
        ].join("\n");
      const read = (transactions: JournalTransactionPublic[], text: string) => {
        expect(unevenTotalEntries({ ...base, transactions })).toEqual([SALE]);
        return composeGains({
          ...base,
          transactions,
          sources: new Map([[SALE, text]]),
        });
      };
      /** One 1-unit row per lot at 100, 110, …: proceeds and gain. */
      const rowsOf = (pairs: [string, string][]) =>
        pairs.map(([proceeds, gain], index) => [
          "1",
          proceeds,
          String(100 + 10 * index),
          gain,
        ]);

      it.each([
        [
          "two equal totals",
          [
            "Assets:E1   -3 VTI {} @@ 1000.00 USD",
            "Assets:E1   -3 VTI {} @@ 1000.00 USD",
          ],
          [
            ["333.33", "233.33"],
            ["333.34", "223.34"],
            ["333.33", "213.33"],
            ["333.33", "203.33"],
            ["333.34", "193.34"],
            ["333.33", "183.33"],
          ],
          "1250",
        ],
        [
          "two totals at one per-unit price",
          [
            "Assets:E1   -3 VTI {} @@ 1000.00 USD",
            "Assets:E1   -6 VTI {} @@ 2000.00 USD",
          ],
          [
            ["333.33", "233.33"],
            ["333.34", "223.34"],
            ["333.33", "213.33"],
            ["333.33", "203.33"],
            ["333.34", "193.34"],
            ["333.33", "183.33"],
            ["333.33", "173.33"],
            ["333.34", "163.34"],
            ["333.33", "153.33"],
          ],
          "1740",
        ],
        [
          "two spellings of one total",
          [
            "Assets:E1   -3 VTI {} @@ 1000.00 USD",
            "Assets:E1   -3 VTI {} @@ 1000.0 USD",
          ],
          [
            ["333.33", "233.33"],
            ["333.34", "223.34"],
            ["333.33", "213.33"],
            ["333.3", "203.3"],
            ["333.4", "193.4"],
            ["333.3", "183.3"],
          ],
          "1250",
        ],
      ] as [string, string[], [string, string][], string][])(
        "splits %s line by line at each line's written places",
        (_, lines, pairs, booked) => {
          const lots = ones(pairs.length);
          const result = read(
            [
              txn(
                "2025-06-01",
                lots.map(([, cost]) =>
                  leg("Assets:E1", "-1", cost, THIRD_OF_1000),
                ),
              ),
              bought("Assets:E1", lots),
            ],
            source(...lines),
          );
          expect(figures(result)).toEqual(rowsOf(pairs));
          expect(result.totals.one_year_or_less).toEqual({ USD: booked });
        },
      );

      it("deals a lot both lines reduce to each line by cumulative quantity", () => {
        // Three 2-unit lots: the first line takes the lot at 100 and one
        // unit at 110, the second the other unit at 110 and the lot at 120.
        const lots: [string, string][] = [
          ["2", "100.00"],
          ["2", "110.00"],
          ["2", "120.00"],
        ];
        const result = read(
          [
            txn("2025-06-01", [
              leg("Assets:E1", "-2", "100.00", THIRD_OF_1000),
              leg("Assets:E1", "-1", "110.00", THIRD_OF_1000),
              leg("Assets:E1", "-1", "110.00", THIRD_OF_1000),
              leg("Assets:E1", "-2", "120.00", THIRD_OF_1000),
            ]),
            bought("Assets:E1", lots),
          ],
          source(
            "Assets:E1   -3 VTI {} @@ 1000.00 USD",
            "Assets:E1   -3 VTI {} @@ 1000.0 USD",
          ),
        );
        expect(figures(result)).toEqual([
          ["2", "666.67", "200", "466.67"],
          ["1", "333.33", "110", "223.33"],
          ["1", "333.3", "110", "223.3"],
          ["2", "666.7", "240", "426.7"],
        ]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "1340" });
      });

      it("starts a later run of the same account and price after the lines earlier runs took", () => {
        // A cash leg between the lines makes two runs of one total each.
        const lots = ones(6);
        const sale = (from: number, to: number) =>
          lots
            .slice(from, to)
            .map(([, cost]) => leg("Assets:E1", "-1", cost, THIRD_OF_1000));
        const result = read(
          [
            txn("2025-06-01", [
              ...sale(0, 3),
              { account: "Assets:Cash", number: "1000.00", currency: "USD" },
              ...sale(3, 6),
            ]),
            bought("Assets:E1", lots),
          ],
          source(
            "Assets:E1   -3 VTI {} @@ 1000.00 USD",
            "Assets:Cash   1000.00 USD",
            "Assets:E1   -3 VTI {} @@ 1000.0 USD",
          ),
        );
        expect(result.rows.map((row) => row.proceeds.number)).toEqual([
          "333.33",
          "333.34",
          "333.33",
          "333.3",
          "333.4",
          "333.3",
        ]);
      });

      it("reads a flagged, commented or grouped line, and leaves a line of another price its own", () => {
        const lots = ones(7);
        const result = read(
          [
            txn("2025-06-01", [
              ...lots
                .slice(0, 6)
                .map(([, cost]) => leg("Assets:E1", "-1", cost, THIRD_OF_1000)),
              leg("Assets:E1", "-1", "160.00", "333.3333"),
            ]),
            bought("Assets:E1", lots),
          ],
          source(
            "Assets:E1   -3 VTI {} @@ 1000.00 USD ; first",
            "! Assets:E1   -3 VTI {} @@ 1,000 USD",
            "Assets:E1   -1 VTI {} @@ 333.3333 USD",
          ),
        );
        expect(result.rows.map((row) => row.proceeds.number)).toEqual([
          "333.33",
          "333.34",
          "333.33",
          "333",
          "334",
          "333",
          "333.3333",
        ]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "1423.3333" });
      });

      it("takes a cover's share of each line as its basis", () => {
        // Six 1-unit shorts at 100 to 105, covered by `3 VTI {} @@ 10.00 USD`
        // and `3 VTI {} @@ 10.0 USD`: the ledger books `-595.00 USD`.
        const shorts: [string, string][] = Array.from(
          { length: 6 },
          (_, index) => ["-1", `${100 + index}.00`],
        );
        const result = read(
          [
            txn(
              "2025-06-01",
              shorts.map(([, cost]) =>
                leg(
                  "Liabilities:Short",
                  "1",
                  cost,
                  "3.333333333333333333333333333",
                ),
              ),
            ),
            bought("Liabilities:Short", shorts),
          ],
          source(
            "Liabilities:Short   3 VTI {} @@ 10.00 USD",
            "Liabilities:Short   3 VTI {} @@ 10.0 USD",
          ),
        );
        expect(result.rows.map((row) => row.basis.number)).toEqual([
          "3.33",
          "3.34",
          "3.33",
          "3.3",
          "3.4",
          "3.3",
        ]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "595" });
      });

      it.each([
        [
          "keeps its total's places when its one line writes units as arithmetic",
          ["Assets:E1   -(1 + 2) VTI {} @@ 1000.00 USD"],
          3,
          ["333.33", "333.34", "333.33"],
        ],
        [
          "shares by quantity when two lines write units as arithmetic",
          [
            "Assets:E1   -(1 + 2) VTI {} @@ 1000.00 USD",
            "Assets:E1   -(1 + 2) VTI {} @@ 1000.00 USD",
          ],
          6,
          Array.from({ length: 6 }, () => THIRD_OF_1000),
        ],
        [
          "shares by quantity when no line's total over its units is the run's price",
          [
            "Assets:E1   -2 VTI {} @@ 666.67 USD",
            "Assets:E1   -4 VTI {} @@ 1333.33 USD",
          ],
          6,
          Array.from({ length: 6 }, () => THIRD_OF_1000),
        ],
      ] as [string, string[], number, string[]][])(
        "%s",
        (_, lines, count, proceeds) => {
          const lots = ones(count);
          const result = read(
            [
              txn(
                "2025-06-01",
                lots.map(([, cost]) =>
                  leg("Assets:E1", "-1", cost, THIRD_OF_1000),
                ),
              ),
              bought("Assets:E1", lots),
            ],
            source(...lines),
          );
          expect(result.rows.map((row) => row.proceeds.number)).toEqual(
            proceeds,
          );
        },
      );
    });

    describe("a lot opened at a {{total}} or {P # T} cost (the CLI's w1/621 twin)", () => {
      // `3 HOOL {{1000.00 USD}}`: the journal carries only the divided
      // per-unit cost, `1000.00 / 3` at full precision, so basis read
      // `999.999...9` and gain `700.000...01` where the ledger books
      // `1000.00` and `700.00`.
      const totalCost = {
        number: "333.3333333333333333333333333",
        currency: "USD",
        date: "2025-01-02",
      };
      // `3 HOOL {300.00 # 10.00 USD}`, booked at `(10.00 + 300.00 × 3) ÷ 3`.
      const compoundCost = {
        number: "303.3333333333333333333333333",
        currency: "USD",
        date: "2025-01-02",
      };
      const opening = (number: string, account: string, cost = totalCost) =>
        txn("2025-01-02", [
          { account, number, cost },
          { account: "Assets:Cash", number: "-1000.00", currency: "USD" },
        ]);
      /** An entry's source text by its hash, as its context answers it. */
      const entrySource = (date: string, lines: string[]) =>
        [
          `h-${date}`,
          [`${date} * "entry"`, ...lines.map((line) => `  ${line}`)].join("\n"),
        ] as const;
      /** The opening's source, and each later sale's. */
      const openingSource = (
        line: string,
        ...sales: (readonly [string, string])[]
      ) =>
        new Map([
          entrySource("2025-01-02", [line, "Assets:Cash  -1000.00 USD"]),
          ...sales,
        ]);
      /**
       * A sale's (or a cover's) source: the reducing line at `price` per
       * unit, the cash, and the gain left to booking, or written when
       * `written` is set.
       */
      const saleSource = (
        date: string,
        line: string,
        cash: string,
        written?: string,
      ) =>
        entrySource(date, [
          line,
          `Assets:Cash  ${cash} USD`,
          written === undefined
            ? "Income:Gains"
            : `Income:Gains  ${written} USD`,
        ]);
      /**
       * A sale (or cover) as the hosted journal answers it: the reducing
       * leg, then the cash and the gain the engine booked, in USD.
       */
      const sellAt = (
        date: string,
        number: string,
        price: string,
        account: string,
        [cash, gain]: string[],
        cost = totalCost,
      ) =>
        txn(date, [
          {
            account,
            number,
            cost,
            price: { number: price, currency: "USD" },
          },
          { account: "Assets:Cash", number: cash!, currency: "USD" },
          { account: "Income:Gains", number: gain!, currency: "USD" },
        ]);

      it("takes the basis from the written total, not the divided cost", () => {
        const result = composeGains({
          ...base,
          transactions: [
            sellAt("2025-03-01", "-3", "500.00", "Assets:Broker", [
              "1500.00",
              "-500.00",
            ]),
            opening("3", "Assets:Broker"),
          ],
          sources: openingSource(
            "Assets:Broker  3 HOOL {{1000.00 USD}}",
            saleSource(
              "2025-03-01",
              "Assets:Broker  -3 HOOL {} @ 500.00 USD",
              "1500.00",
            ),
          ),
        });
        expect(figures(result)).toEqual([["3", "1500", "1000", "500"]]);
      });

      it.each([
        [
          // A running share of the total read 333.34 for the middle sale, a
          // 266.66 gain no posting holds, and the rows totalled 800 (w1/622).
          "{{1000.00 USD, 2025-01-02}} sold in cents",
          "{{1000.00 USD, 2025-01-02}}",
          ["600.00", "600.00", "-266.67"],
          ["333.33", "266.67"],
          "800.01",
        ],
        [
          // Read only plainly, the total multiplied back to
          // 333.3333333333333333333333333 and 266.6666666666666666666666667
          // (w31-routine/625).
          "{{(500.00 + 500.00) USD}} sold in cents",
          "{{(500.00 + 500.00) USD}}",
          ["600.00", "600.00", "-266.67"],
          ["333.33", "266.67"],
          "800.01",
        ],
        [
          // Rounded where the cost was written, these read 333 and 267.
          "{{1000 USD}} sold in cents",
          "{{1000 USD}}",
          ["600.00", "600.00", "-266.67"],
          ["333.33", "266.67"],
          "800.01",
        ],
        [
          // A sale written finer books its gain finer; cents read 266.67.
          "{{1000.00 USD}} sold in tenths of a cent",
          "{{1000.00 USD}}",
          ["600.000", "600.000", "-266.667"],
          ["333.333", "266.667"],
          "800.001",
        ],
        [
          // Whole numbers under `*:0.001`: the engine rounds the gain there.
          "{{1000.00 USD}} sold in whole numbers, gain rounded",
          "{{1000.00 USD}}",
          ["600", "600", "-266.667"],
          ["333.333", "266.667"],
          "800.001",
        ],
        [
          // Whole numbers with no default leave the gain unrounded, and the
          // basis stays unrounded beside it. Rounded where the cost was
          // written, it read 333.33 against that booked gain (w1/632).
          "{{1000.00 USD}} sold in whole numbers, gain unrounded",
          "{{1000.00 USD}}",
          ["600", "600", "-266.6666666666666666666666667"],
          ["333.3333333333333333333333333", "266.6666666666666666666666667"],
          "800.0000000000000000000000001",
        ],
        [
          // Rounded where `{{1000 USD}}` was written, each row read 333 and
          // 267, and the rows totalled 801 against a booked 800 (w1/632).
          "{{1000 USD}} sold in whole numbers",
          "{{1000 USD}}",
          ["600", "600", "-266.6666666666666666666666667"],
          ["333.3333333333333333333333333", "266.6666666666666666666666667"],
          "800.0000000000000000000000001",
        ],
      ])(
        "reads each separate sale of %s as the sale booked it",
        (_, spec, [price, cash, gain], [basis, booked], total) => {
          const dates = ["2025-05-01", "2025-04-01", "2025-03-01"];
          const result = composeGains({
            ...base,
            transactions: [
              ...dates.map((date) =>
                sellAt(date, "-1", price!, "Assets:Broker", [cash!, gain!]),
              ),
              opening("3", "Assets:Broker"),
            ],
            sources: openingSource(
              `Assets:Broker  3 HOOL ${spec}`,
              ...dates.map((date) =>
                saleSource(
                  date,
                  `Assets:Broker  -1 HOOL {} @ ${price} USD`,
                  cash!,
                ),
              ),
            ),
          });
          const row = ["1", "600", basis, booked];
          expect(figures(result)).toEqual([row, row, row]);
          expect(result.totals.one_year_or_less).toEqual({ USD: total });
        },
      );

      it("reads a gain each sale writes at the finest places it is written with", () => {
        // Every amount is written, so the engine rounds none. Rounded to the
        // cents of the cash, each row read 266.67 and the rows 800.01
        // against a booked 800.000 (w1/632).
        const gains = ["-266.666", "-266.667", "-266.667"];
        const dates = ["2025-05-01", "2025-04-01", "2025-03-01"];
        const result = composeGains({
          ...base,
          transactions: [
            ...dates.map((date, index) =>
              sellAt(date, "-1", "600.00", "Assets:Broker", [
                "600.00",
                gains[index]!,
              ]),
            ),
            opening("3", "Assets:Broker"),
          ],
          sources: openingSource(
            "Assets:Broker  3 HOOL {{1000.00 USD}}",
            ...dates.map((date, index) =>
              saleSource(
                date,
                "Assets:Broker  -1 HOOL {} @@ 600.00 USD",
                "600.00",
                gains[index],
              ),
            ),
          ),
        });
        const row = ["1", "600", "333.333", "266.667"];
        expect(figures(result)).toEqual([row, row, row]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "800.001" });
      });

      it.each([
        // The engine rounds the gain it fills to the fewest places written.
        [
          "left to booking",
          "598.500",
          "-266.7",
          "Income:Gains",
          "333.3",
          "266.7",
        ],
        [
          "left to booking in a named currency",
          "598.500",
          "-266.7",
          "Income:Gains  USD ; filled in",
          "333.3",
          "266.7",
        ],
        [
          "left to booking, flagged",
          "598.500",
          "-266.7",
          "! Income:Gains",
          "333.3",
          "266.7",
        ],
        // It rounds none it is given, so the basis keeps the most.
        [
          "written",
          "598.5",
          "-266.667",
          "Income:Gains  -266.667 USD",
          "333.333",
          "266.667",
        ],
      ])(
        "reads a sale with a fee in tenths and its gain %s",
        (_, cash, gain, gainLine, basis, booked) => {
          const result = composeGains({
            ...base,
            transactions: [
              txn("2025-03-01", [
                {
                  account: "Assets:Broker",
                  number: "-1",
                  cost: totalCost,
                  price: { number: "600.000", currency: "USD" },
                },
                { account: "Expenses:Fees", number: "1.5", currency: "USD" },
                { account: "Assets:Cash", number: cash, currency: "USD" },
                { account: "Income:Gains", number: gain, currency: "USD" },
              ]),
              opening("3", "Assets:Broker"),
            ],
            sources: openingSource(
              "Assets:Broker  3 HOOL {{1000.00 USD}}",
              entrySource("2025-03-01", [
                "Assets:Broker  -1 HOOL {} @ 600.000 USD",
                "Expenses:Fees  1.5 USD",
                `Assets:Cash  ${cash} USD`,
                gainLine,
              ]),
            ),
          });
          expect(figures(result)).toEqual([["1", "600", basis, booked]]);
        },
      );

      const soldWhole = (cost: typeof totalCost, gain: string) =>
        sellAt(
          "2025-03-01",
          "-3",
          "566.6666666666666666666666667",
          "Assets:Broker",
          ["1700.00", gain],
          cost,
        );
      const soldWholeSource = (written?: string) =>
        saleSource(
          "2025-03-01",
          "Assets:Broker  -3 HOOL {} @@ 1700.00 USD",
          "1700.00",
          written,
        );

      it.each([
        [
          "a compound cost's sale",
          "Assets:Broker  3 HOOL {300.00 # 10.00 USD}",
          soldWhole(compoundCost, "-790.00"),
          soldWholeSource(),
          ["3", "1700", "910", "790"],
        ],
        [
          // A gain the sale writes is rounded by no one, and the basis read
          // 909.9999999999999999999999999 beside it in `bea` (w1/631).
          "a compound cost's sale that writes its gain",
          "Assets:Broker  3 HOOL {300.00 # 10.00 USD}",
          soldWhole(compoundCost, "-790.00"),
          soldWholeSource("-790.00"),
          ["3", "1700", "910", "790"],
        ],
        [
          "its {{total}} twin's sale",
          "Assets:Broker  3 HOOL {{910.00 USD}}",
          soldWhole(compoundCost, "-790.00"),
          soldWholeSource(),
          ["3", "1700", "910", "790"],
        ],
        [
          "a {{total}} sale that writes its gain",
          "Assets:Broker  3 HOOL {{1000.00 USD}}",
          soldWhole(totalCost, "-700.00"),
          soldWholeSource("-700.00"),
          ["3", "1700", "1000", "700"],
        ],
        [
          "a compound cost's cover",
          "Liabilities:Short  -3 HOOL {300.00 # 10.00 USD}",
          sellAt(
            "2025-03-01",
            "3",
            "100.00",
            "Liabilities:Short",
            ["-300.00", "-610.00"],
            compoundCost,
          ),
          saleSource(
            "2025-03-01",
            "Liabilities:Short  3 HOOL {} @ 100.00 USD",
            "-300.00",
          ),
          ["3", "910", "300", "610"],
        ],
      ])(
        "reads %s without the quotient's residue",
        (_, line, sale, source, row) => {
          // Multiplied back, the compound cost read 909.9999999999999999999999999.
          const account = line.trim().split(/\s+/u)[0]!;
          const number = line.includes("-3") ? "-3" : "3";
          const cost = sale.postings[0]!.cost as typeof totalCost;
          const result = composeGains({
            ...base,
            transactions: [sale, opening(number, account, cost)],
            sources: openingSource(line, source),
          });
          expect(figures(result)).toEqual([row]);
          expect(result.totals.one_year_or_less).toEqual({ USD: row[3] });
        },
      );

      it("reads a cover in whole numbers at the quotient it books", () => {
        // The engine rounds no gain of a cover written in whole numbers, so
        // its proceeds stay the quotient; rounded where `{{1000 USD}}` was
        // written, they read 333 (w1/632).
        const result = composeGains({
          ...base,
          transactions: [
            sellAt("2025-03-01", "1", "300", "Liabilities:Short", [
              "-300",
              "-33.3333333333333333333333333",
            ]),
            opening("-3", "Liabilities:Short"),
          ],
          sources: openingSource(
            "Liabilities:Short  -3 HOOL {{1000 USD}}",
            saleSource(
              "2025-03-01",
              "Liabilities:Short  1 HOOL {} @ 300 USD",
              "-300",
            ),
          ),
        });
        expect(figures(result)).toEqual([
          [
            "1",
            "333.3333333333333333333333333",
            "300",
            "33.3333333333333333333333333",
          ],
        ]);
      });
      it("reads separate sales of a compound cost as each booked its gain", () => {
        const result = composeGains({
          ...base,
          transactions: [
            sellAt(
              "2025-04-01",
              "-2",
              "400.00",
              "Assets:Broker",
              ["800.00", "-193.33"],
              compoundCost,
            ),
            sellAt(
              "2025-03-01",
              "-1",
              "400.00",
              "Assets:Broker",
              ["400.00", "-96.67"],
              compoundCost,
            ),
            opening("3", "Assets:Broker", compoundCost),
          ],
          sources: openingSource(
            "Assets:Broker  3 HOOL {300.00 # 10.00 USD}",
            saleSource(
              "2025-04-01",
              "Assets:Broker  -2 HOOL {} @ 400.00 USD",
              "800.00",
            ),
            saleSource(
              "2025-03-01",
              "Assets:Broker  -1 HOOL {} @ 400.00 USD",
              "400.00",
            ),
          ),
        });
        expect(figures(result)).toEqual([
          ["1", "400", "303.33", "96.67"],
          ["2", "800", "606.67", "193.33"],
        ]);
        expect(result.totals.one_year_or_less).toEqual({ USD: "290" });
      });

      /** The whole lot sold for 1500.00, its gain left to booking. */
      const soldAll = (cost: typeof totalCost) =>
        sellAt(
          "2025-03-01",
          "-3",
          "500.00",
          "Assets:Broker",
          ["1500.00", cost === totalCost ? "-500.00" : "-590.00"],
          cost,
        );
      const soldAllSource = saleSource(
        "2025-03-01",
        "Assets:Broker  -3 HOOL {} @ 500.00 USD",
        "1500.00",
      );

      it.each([
        ["{{2025-01-02, 1000.00 USD}}", totalCost, "1000"],
        ["{{1,000.00 USD}}", totalCost, "1000"],
        ['{{1000.00 USD, "lot #1"}} ; {{5 USD}}', totalCost, "1000"],
        ["{{1000USD}}", totalCost, "1000"],
        ["{{(500 * 2) USD}}", totalCost, "1000"],
        ["{{2025-01-02, -(-1000.00) USD}}", totalCost, "1000"],
        ["{(100.00 + 200.00) # 10.00 USD}", compoundCost, "910"],
        ["{300.00 # 20.00/2 USD, 2025-01-02}", compoundCost, "910"],
        ["{# 1000.00 USD}", totalCost, "1000"],
        ["{0 # 1000.00 USD, 2025-01-02}", totalCost, "1000"],
        ["{300 #10.00 USD, 2025-01-02}", compoundCost, "910"],
        ['{2025-01-02, 300.00 # 10.00 USD, "x"}', compoundCost, "910"],
      ])("reads the total written `3 HOOL %s`", (spec, cost, basis) => {
        const result = composeGains({
          ...base,
          transactions: [soldAll(cost), opening("3", "Assets:Broker", cost)],
          sources: openingSource(
            `Assets:Broker  3 HOOL ${spec}`,
            soldAllSource,
          ),
        });
        expect(result.rows.map((row) => row.basis.number)).toEqual([basis]);
      });

      it.each([
        [
          "a total that is no amount",
          "Assets:Broker  3 HOOL {{(500 * 2 USD}}",
          totalCost,
        ],
        [
          "a total in another currency",
          "Assets:Broker  3 HOOL {{1000.00 EUR}}",
          totalCost,
        ],
        [
          "a total the cost is not",
          "Assets:Broker  3 HOOL {{999.00 USD}}",
          totalCost,
        ],
        [
          "another account's line",
          "Assets:Other  3 HOOL {{1000.00 USD}}",
          totalCost,
        ],
        [
          "a total in a comment",
          "Assets:Broker  3 HOOL {333.3333333333333333333333333 USD} ; {{1000.00 USD}}",
          totalCost,
        ],
        [
          "a total left to interpolation",
          "Assets:Broker  3 HOOL {300.00 # USD}",
          compoundCost,
        ],
      ])("multiplies the cost back for %s", (_, line, cost) => {
        const result = composeGains({
          ...base,
          transactions: [soldAll(cost), opening("3", "Assets:Broker", cost)],
          sources: openingSource(line, soldAllSource),
        });
        // Three units at the quotient, rounded to Python's 28 digits.
        const residue =
          cost === totalCost
            ? "999.9999999999999999999999999"
            : "909.9999999999999999999999999";
        expect(result.rows.map((row) => row.basis.number)).toEqual([residue]);
      });

      it("names the opening and the sale of a divided total cost for their source", () => {
        for (const cost of [totalCost, compoundCost]) {
          const transactions = [
            soldAll(cost),
            opening("3", "Assets:Broker", cost),
          ];
          expect(unevenTotalEntries({ ...base, transactions })).toEqual([
            "h-2025-03-01",
            "h-2025-01-02",
          ]);
        }
      });

      it("multiplies the cost back for a sale whose source it has not read", () => {
        // The journal does not say which amount booking filled in.
        const result = composeGains({
          ...base,
          transactions: [soldAll(totalCost), opening("3", "Assets:Broker")],
          sources: openingSource("Assets:Broker  3 HOOL {{1000.00 USD}}"),
        });
        expect(result.rows.map((row) => row.basis.number)).toEqual([
          "999.9999999999999999999999999",
        ]);
      });
    });

    it("does not pool two accounts' sales at one price", () => {
      const result = composeGains({
        ...base,
        transactions: [
          txn("2024-06-01", [
            {
              account: "Assets:Broker",
              number: "-0.333",
              cost: lotA,
              price: { number: ENGINE_5_OVER_0_333, currency: "USD" },
            },
            {
              account: "Assets:Other",
              number: "-0.333",
              cost: lotA,
              price: { number: ENGINE_5_OVER_0_333, currency: "USD" },
            },
          ]),
          txn("2024-01-03", [
            { account: "Assets:Broker", number: "0.333", cost: lotA },
            { account: "Assets:Other", number: "0.333", cost: lotA },
          ]),
        ],
      });
      expect(figures(result)).toEqual([
        ["0.333", "5", "33.3", "-28.3"],
        ["0.333", "5", "33.3", "-28.3"],
      ]);
    });
  });

  describe("a lot dated after the sale that reduces it (w1/551)", () => {
    // w1/549's repro as the hosted journal answers it: a 2025-06-01 purchase
    // whose lot is dated 2026-06-01, a mistyped year only a hand edit writes,
    // then a 2025-07-01 sale. Counted from the lot's date the sale was held
    // -335 days, and its gain went under one year or less.
    const late = { number: "100.00", currency: "USD", date: "2026-06-01" };
    const onTime = { number: "90.00", currency: "USD", date: "2025-06-01" };
    const price = { number: "120.00", currency: "USD" };
    const purchase = (lot: {
      number: string;
      currency: string;
      date: string;
    }) =>
      txn("2025-06-01", [
        { account: "Assets:Broker", number: "2", cost: lot },
        { account: "Assets:Cash", number: "-200.00", currency: "USD" },
      ]);
    const sell = (
      date: string,
      lots: { number: string; currency: string; date: string }[],
      withPrice = true,
    ) =>
      txn(date, [
        ...lots.map((lot) => ({
          account: "Assets:Broker",
          number: "-1",
          cost: lot,
          price: withPrice ? price : null,
        })),
        { account: "Assets:Cash", number: "120.00", currency: "USD" },
        { account: "Income:Gains", number: "-20.00", currency: "USD" },
      ]);
    const LATE_SALE = {
      date: "2025-07-01",
      entry_hash: "h-2025-07-01",
      account: "Assets:Broker",
      commodity: "HOOL",
      acquired: "2026-06-01",
      label: null,
    };

    it("gives the sale no holding period, totals it as unknown and names it", () => {
      const result = composeGains({
        ...base,
        transactions: [sell("2025-07-01", [late]), purchase(late)],
      });
      expect(result.rows).toEqual([
        {
          account: "Assets:Broker",
          commodity: "HOOL",
          acquired: "2026-06-01",
          label: null,
          sold: "2025-07-01",
          held_days: null,
          long_held: null,
          quantity: { number: "1", currency: "HOOL" },
          proceeds: { number: "120", currency: "USD" },
          basis: { number: "100", currency: "USD" },
          gain: { number: "20", currency: "USD" },
        },
      ]);
      expect(result.totals).toEqual({
        one_year_or_less: {},
        more_than_one_year: {},
        holding_unknown: { USD: "20" },
      });
      expect(result.lots_dated_after_sale).toEqual([LATE_SALE]);
    });

    it("leaves the other lot of the same sale its holding period", () => {
      const result = composeGains({
        ...base,
        transactions: [
          sell("2025-07-01", [onTime, late]),
          purchase(late),
          purchase(onTime),
        ],
      });
      expect(
        result.rows.map((row) => [row.acquired, row.held_days, row.long_held]),
      ).toEqual([
        ["2025-06-01", 30, false],
        ["2026-06-01", null, null],
      ]);
      expect(result.totals).toEqual({
        one_year_or_less: { USD: "30" },
        more_than_one_year: {},
        holding_unknown: { USD: "20" },
      });
      expect(result.lots_dated_after_sale).toEqual([LATE_SALE]);
    });

    it("names the lot's label", () => {
      const labelled = { ...late, label: "grant-1" };
      const result = composeGains({
        ...base,
        transactions: [sell("2025-07-01", [labelled]), purchase(labelled)],
      });
      expect(result.lots_dated_after_sale).toEqual([
        { ...LATE_SALE, label: "grant-1" },
      ]);
    });

    it("counts a lot dated on its sale's day, or before its own entry, as held", () => {
      // A transfer-in keeps the original purchase date, before its entry.
      const sameDay = { ...late, date: "2025-07-01" };
      const transferIn = { ...late, date: "2020-01-15" };
      const result = composeGains({
        ...base,
        transactions: [
          sell("2025-07-01", [sameDay, transferIn]),
          purchase(sameDay),
          purchase(transferIn),
        ],
      });
      expect(
        result.rows.map((row) => [row.acquired, row.held_days, row.long_held]),
      ).toEqual([
        ["2025-07-01", 0, false],
        ["2020-01-15", 1994, true],
      ]);
      expect(result.lots_dated_after_sale).toEqual([]);
    });

    it("narrows the list with the rows, by sale date and account", () => {
      const transactions = [sell("2025-07-01", [late]), purchase(late)];
      for (const narrowed of [
        { start: "2025-07-02" },
        { end: "2025-06-30" },
        { window: new Set<string>(["h-2025-06-01"]) },
        { inScope: (name: string) => name === "Assets:Cash" },
      ]) {
        const result = composeGains({ ...base, transactions, ...narrowed });
        expect(result.rows).toEqual([]);
        expect(result.lots_dated_after_sale).toEqual([]);
      }
    });

    it("lists a sale without a price only as unpriced, which has no holding period", () => {
      const result = composeGains({
        ...base,
        transactions: [sell("2025-07-01", [late], false), purchase(late)],
      });
      expect(result.rows).toEqual([]);
      expect(result.unpriced_reductions).toEqual([
        {
          ...LATE_SALE,
          quantity: { number: "1", currency: "HOOL" },
          cost: { number: "100", currency: "USD" },
        },
      ]);
      expect(result.lots_dated_after_sale).toEqual([]);
    });
  });

  describe("zero-unit costed postings (w31-routine/599)", () => {
    const emptyTotals = {
      one_year_or_less: {},
      more_than_one_year: {},
      holding_unknown: {},
    };
    const lot = { number: "100", currency: "USD", date: "2026-01-05" };
    const buyLong = txn("2026-01-05", [
      {
        account: "Assets:QA:Broker",
        number: "10",
        currency: "QAAPL",
        cost: lot,
      },
      { account: "Assets:QA:Cash", number: "-1000", currency: "USD" },
    ]);
    const pricedZeroLong = txn("2026-06-01", [
      {
        account: "Assets:QA:Broker",
        number: "0",
        currency: "QAAPL",
        cost: lot,
        price: { number: "120", currency: "USD" },
      },
      { account: "Assets:QA:Cash", number: "0", currency: "USD" },
    ]);
    const unpricedZeroLong = txn("2026-06-02", [
      {
        account: "Assets:QA:Broker",
        number: "0",
        currency: "QAAPL",
        cost: lot,
      },
      { account: "Assets:QA:Cash", number: "0", currency: "USD" },
    ]);

    it("ignores priced and unpriced zero-unit costed postings against a long lot", () => {
      const noneStyleZero = txn("2026-06-03", [
        {
          account: "Assets:QA:Broker",
          number: "0.00",
          currency: "QAAPL",
          cost: { number: "100", currency: "USD", date: "" },
          price: { number: "120", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "0", currency: "USD" },
      ]);
      const result = composeGains({
        ...base,
        transactions: [
          noneStyleZero,
          unpricedZeroLong,
          pricedZeroLong,
          buyLong,
        ],
      });
      expect(result).toEqual({
        rows: [],
        totals: emptyTotals,
        unpriced_reductions: [],
        lots_dated_after_sale: [],
        warnings: [],
      });
    });

    it("ignores priced and unpriced zero-unit postings against a lot dated after the transaction", () => {
      const futureLot = { number: "100", currency: "USD", date: "2027-01-05" };
      const buyFuture = txn("2026-01-05", [
        {
          account: "Assets:QA:Broker",
          number: "10",
          currency: "QAAPL",
          cost: futureLot,
        },
        { account: "Assets:QA:Cash", number: "-1000", currency: "USD" },
      ]);
      const pricedZero = txn("2026-06-01", [
        {
          account: "Assets:QA:Broker",
          number: "0",
          currency: "QAAPL",
          cost: futureLot,
          price: { number: "120", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "0", currency: "USD" },
      ]);
      const unpricedZero = txn("2026-06-02", [
        {
          account: "Assets:QA:Broker",
          number: "0",
          currency: "QAAPL",
          cost: futureLot,
        },
        { account: "Assets:QA:Cash", number: "0", currency: "USD" },
      ]);
      const result = composeGains({
        ...base,
        transactions: [unpricedZero, pricedZero, buyFuture],
      });
      expect(result).toEqual({
        rows: [],
        totals: emptyTotals,
        unpriced_reductions: [],
        lots_dated_after_sale: [],
        warnings: [],
      });
    });

    it("ignores priced and unpriced zero-unit costed postings against a short lot (normal and backdated)", () => {
      const futureLot = { number: "100", currency: "USD", date: "2027-01-05" };
      const openShort = txn("2026-01-05", [
        {
          account: "Assets:QA:Broker",
          number: "-10",
          currency: "QAAPL",
          cost: lot,
          price: { number: "100", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "1000", currency: "USD" },
      ]);
      const openBackdatedShort = txn("2026-01-05", [
        {
          account: "Assets:QA:Broker",
          number: "-5",
          currency: "QMSFT",
          cost: futureLot,
          price: { number: "100", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "500", currency: "USD" },
      ]);
      const pricedZeroShort = txn("2026-06-01", [
        {
          account: "Assets:QA:Broker",
          number: "0",
          currency: "QAAPL",
          cost: lot,
          price: { number: "80", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "0", currency: "USD" },
      ]);
      const unpricedZeroShort = txn("2026-06-02", [
        {
          account: "Assets:QA:Broker",
          number: "-0",
          currency: "QAAPL",
          cost: lot,
        },
        { account: "Assets:QA:Cash", number: "0", currency: "USD" },
      ]);
      const pricedZeroBackdatedShort = txn("2026-06-03", [
        {
          account: "Assets:QA:Broker",
          number: "0",
          currency: "QMSFT",
          cost: futureLot,
          price: { number: "80", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "0", currency: "USD" },
      ]);
      const result = composeGains({
        ...base,
        transactions: [
          pricedZeroBackdatedShort,
          unpricedZeroShort,
          pricedZeroShort,
          openBackdatedShort,
          openShort,
        ],
      });
      expect(result).toEqual({
        rows: [],
        totals: emptyTotals,
        unpriced_reductions: [],
        lots_dated_after_sale: [],
        warnings: [],
      });
    });

    it("keeps genuine partial/full sales and short covers unchanged alongside zero-unit postings", () => {
      const partialSale = txn("2026-07-01", [
        {
          account: "Assets:QA:Broker",
          number: "-4",
          currency: "QAAPL",
          cost: lot,
          price: { number: "120", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "480", currency: "USD" },
      ]);
      const closingSale = txn("2026-08-01", [
        {
          account: "Assets:QA:Broker",
          number: "-6",
          currency: "QAAPL",
          cost: lot,
          price: { number: "130", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "780", currency: "USD" },
      ]);
      const openShort = txn("2026-01-05", [
        {
          account: "Assets:QA:Short",
          number: "-5",
          currency: "QMSFT",
          cost: lot,
          price: { number: "100", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "500", currency: "USD" },
      ]);
      const zeroShort = txn("2026-06-01", [
        {
          account: "Assets:QA:Short",
          number: "0",
          currency: "QMSFT",
          cost: lot,
          price: { number: "80", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "0", currency: "USD" },
      ]);
      const shortCover = txn("2026-09-01", [
        {
          account: "Assets:QA:Short",
          number: "2",
          currency: "QMSFT",
          cost: lot,
          price: { number: "80", currency: "USD" },
        },
        { account: "Assets:QA:Cash", number: "-160", currency: "USD" },
      ]);

      const result = composeGains({
        ...base,
        transactions: [
          shortCover,
          closingSale,
          partialSale,
          unpricedZeroLong,
          pricedZeroLong,
          zeroShort,
          openShort,
          buyLong,
        ],
      });
      expect(
        result.rows.map((row) => [
          row.account,
          row.commodity,
          row.sold,
          row.quantity.number,
          row.proceeds.number,
          row.basis.number,
          row.gain.number,
        ]),
      ).toEqual([
        ["Assets:QA:Broker", "QAAPL", "2026-07-01", "4", "480", "400", "80"],
        ["Assets:QA:Broker", "QAAPL", "2026-08-01", "6", "780", "600", "180"],
        ["Assets:QA:Short", "QMSFT", "2026-09-01", "2", "200", "160", "40"],
      ]);
      expect(result.totals).toEqual({
        one_year_or_less: { USD: "300" },
        more_than_one_year: {},
        holding_unknown: {},
      });
      expect(result.unpriced_reductions).toEqual([]);
      expect(result.lots_dated_after_sale).toEqual([]);
    });
  });

  // w31-routine/674, the CLI's w1/768: the same ledger and cases as
  // `cli/tests/test_report_capital_gains_by_another_account.py`.
  describe("an account that the sales post to, but that held none of the lots", () => {
    const usd = (account: string, number: string) => ({
      account,
      number,
      currency: "USD",
    });
    /** Units of a lot bought on 2023-01-02, at a price when they are sold at one. */
    const lot = (
      account: string,
      number: string,
      currency: string,
      per: string,
      price?: string,
    ) => ({
      account,
      number,
      currency,
      cost: { number: per, currency: "USD", date: "2023-01-02" },
      price: price === undefined ? null : { number: price, currency: "USD" },
    });
    const transactions = [
      txn("2023-01-02", [
        lot("Assets:Broker", "40", "VTI", "100.00"),
        lot("Assets:IRA", "20", "VTI", "100.00"),
        lot("Assets:IRA", "5", "BND", "60.00"),
        usd("Equity:Opening", "-6300.00"),
      ]),
      txn("2024-02-01", [
        usd("Assets:Bank", "900.00"),
        usd("Income:Salary", "-900.00"),
      ]),
      // A transfer, and a split beside a dividend: no sale.
      txn("2024-02-02", [
        lot("Assets:Broker", "-2", "VTI", "100.00"),
        lot("Assets:Moved", "2", "VTI", "100.00"),
      ]),
      txn("2024-02-03", [
        lot("Assets:IRA", "-5", "BND", "60.00"),
        lot("Assets:IRA", "10", "BND", "30.00"),
        usd("Assets:IRA", "4.00"),
        usd("Income:Dividends", "-4.00"),
      ]),
      txn("2024-03-01", [
        lot("Assets:Broker", "-10", "VTI", "100.00", "150.00"),
        usd("Assets:Bank", "1490.00"),
        usd("Expenses:Fees", "10.00"),
        usd("Income:Gains:Taxable", "-500.00"),
      ]),
      txn("2024-06-04", [
        lot("Assets:IRA", "-10", "VTI", "100.00", "151.00"),
        usd("Assets:IRA", "1510.00"),
        usd("Income:Gains:Retirement", "-510.00"),
      ]),
      txn("2025-03-03", [
        lot("Assets:Broker", "-4", "VTI", "100.00"),
        usd("Assets:Bank", "640.00"),
        usd("Income:Gains:Taxable", "-240.00"),
      ]),
      txn("2025-06-02", [
        lot("Assets:IRA", "-1", "VTI", "100.00", "90.00"),
        usd("Assets:IRA", "90.00"),
        usd("Expenses:Losses", "10.00"),
      ]),
      // The sale inside the IRA is undone.
      txn("2026-01-05", [
        lot("Assets:IRA", "10", "VTI", "100.00", "151.00"),
        usd("Assets:IRA", "-1510.00"),
        usd("Income:Gains:Retirement", "510.00"),
      ]),
    ].reverse();

    type Options = {
      account?: string;
      start?: string;
      end?: string;
      year?: string;
    };
    const report = (
      { account, start, end, year }: Options,
      entries = transactions,
    ) =>
      composeGains({
        ...base,
        transactions: entries,
        account,
        inScope: accountPredicate(account, ROOTS, lotEntryAccounts(entries)),
        window:
          year === undefined
            ? null
            : new Set(
                entries
                  .filter(({ date }) => date.startsWith(year))
                  .map((entry) => entry.entry_hash),
              ),
        start: start ?? null,
        end: end ?? null,
      });
    const line = (account: string, what: string, holders: string) =>
      `No sales from ${account}: \`account\` selects the account that held what was sold. ${what} that post to ${account} are listed under ${holders}.`;

    const SALES = "Sales";
    const UNPRICED = "Lot reductions without a price";
    const BOTH = "Sales and lot reductions without a price";
    const day = "2024-06-04";
    const TAXABLE = "Income:Gains:Taxable";

    it.each<[Options & { account: string }, string, string[]]>([
      [{ account: TAXABLE, year: "2024" }, SALES, ["Assets:Broker"]],
      [{ account: TAXABLE, year: "2025" }, UNPRICED, ["Assets:Broker"]],
      [{ account: TAXABLE }, BOTH, ["Assets:Broker"]],
      [
        { account: "Income", year: "2024" },
        SALES,
        ["Assets:Broker", "Assets:IRA"],
      ],
      [
        { account: "Income:Gains", start: day, end: day },
        SALES,
        ["Assets:IRA"],
      ],
      [
        { account: "gains:(taxable|other)", year: "2024" },
        SALES,
        ["Assets:Broker"],
      ],
      [{ account: "Assets:Bank", year: "2024" }, SALES, ["Assets:Broker"]],
      [{ account: "Expenses:Fees", year: "2024" }, SALES, ["Assets:Broker"]],
      [{ account: "Expenses:Losses" }, SALES, ["Assets:IRA"]],
      [{ account: "Income:Gains", year: "2026" }, SALES, ["Assets:IRA"]],
    ])("names those that did for %j", (options, what, holders) => {
      const answer = report(options);
      expect(answer).toEqual({
        rows: [],
        totals: {
          one_year_or_less: {},
          more_than_one_year: {},
          holding_unknown: {},
        },
        unpriced_reductions: [],
        lots_dated_after_sale: [],
        warnings: [line(options.account, what, holders.join(" and "))],
      });
      // Each account it names has what the line says it has.
      for (const account of holders) {
        const asked = report({ ...options, account });
        expect(asked.rows.length > 0).toBe(what !== UNPRICED);
        expect(asked.unpriced_reductions.length > 0).toBe(what !== SALES);
        expect(asked.warnings).toEqual([]);
      }
    });

    it.each<[Options, number]>([
      [{}, 5],
      [{ account: "Assets:Broker", year: "2024" }, 1],
      [{ account: "Assets:Broker", year: "2025" }, 1],
      // A filter that finds a sale answers with it, whatever else it matches.
      [{ account: "Broker|Gains", year: "2024" }, 1],
      [{ account: "Broker|Losses", year: "2025" }, 1],
      [{ account: "Assets", year: "2024" }, 2],
      // Held lots, and sold none in the period.
      [{ account: "Assets:IRA", year: "2023" }, 0],
      [{ account: TAXABLE, year: "2023" }, 0],
      [{ account: TAXABLE, start: "2024-03-02", end: "2025-03-02" }, 0],
      // Took part in a transfer, in a split, in no entry with a lot, and matches nothing.
      [{ account: "Assets:Moved" }, 0],
      [{ account: "Income:Dividends" }, 0],
      [{ account: "Income:Salary" }, 0],
      [{ account: "Income:Gains:Taxible" }, 0],
    ])("warns of nothing for %j", (options, listed) => {
      const { rows, unpriced_reductions, warnings } = report(options);
      expect([rows.length + unpriced_reductions.length, warnings]).toEqual([
        listed,
        [],
      ]);
    });

    it.each([
      [3, "Assets:B1, Assets:B2 and Assets:B3"],
      [5, "Assets:B1, Assets:B2, Assets:B3, Assets:B4 and Assets:B5"],
      [
        7,
        "Assets:B1, Assets:B2, Assets:B3, Assets:B4, Assets:B5 and 2 more (leave out `account` to list them all)",
      ],
    ])("names at most five of %i accounts", (count, holders) => {
      const entries = Array.from({ length: count }, (_, index) => {
        const account = `Assets:B${index + 1}`;
        return [
          txn(`2024-01-0${index + 1}`, [
            lot(account, "-1", "VTI", "100.00", "150.00"),
            usd("Assets:Bank", "150.00"),
            usd("Income:Gains", "-50.00"),
          ]),
          txn("2023-01-02", [
            lot(account, "1", "VTI", "100.00"),
            usd("Assets:Bank", "-100.00"),
          ]),
        ];
      });
      const newestFirst = [0, 1].flatMap((which) =>
        entries.map((pair) => pair[which]!),
      );
      expect(report({ account: "Income:Gains" }, newestFirst).warnings).toEqual(
        [line("Income:Gains", SALES, holders)],
      );
    });

    it("quotes a filter with its control characters escaped", () => {
      const [warning] = report({ account: "Taxable|\u001bK" }).warnings;
      expect(warning).toContain("No sales from Taxable|\\u001bK: ");
    });
  });
});
