import { detectRecurrence } from "../screens/merchants-screen/selectors/detect-recurrence";
import {
  buildPayeeSeriesBql,
  mapPayeeSeries,
  payeeSeriesCutoff,
  shiftLedgerMonths,
  PAYEE_SERIES_WINDOW_MONTHS,
} from "../screens/merchants-screen/selectors/payee-series";
import type { QueryResultTableLike } from "../screens/merchants-screen/selectors/bql-table";

const TYPES = [
  { name: "txn_date", dtype: "date" },
  { name: "payee", dtype: "str" },
  { name: "amount", dtype: "Decimal" },
  { name: "currency", dtype: "str" },
];

function table(rows: unknown[][], types = TYPES): QueryResultTableLike {
  return { rows, types };
}

describe("buildPayeeSeriesBql", () => {
  it("is the fixed aliased series statement with an interpolated cutoff", () => {
    const bql = buildPayeeSeriesBql("2023-07-20");
    expect(bql.includes("txn_date")).toBe(true);
    expect(bql.includes("number as amount")).toBe(true);
    expect(bql.includes("payee != ''")).toBe(true);
    expect(bql.includes("account ~ '^Expenses'")).toBe(true);
    expect(bql.includes("date >= 2023-07-20")).toBe(true);
  });
});

describe("shiftLedgerMonths / payeeSeriesCutoff", () => {
  it("shifts calendar months and clamps end-of-month days", () => {
    expect(shiftLedgerMonths("2026-08-20", -PAYEE_SERIES_WINDOW_MONTHS)).toBe(
      "2023-07-20",
    );
    expect(shiftLedgerMonths("2024-01-31", -1)).toBe("2023-12-31");
    expect(shiftLedgerMonths("2024-03-31", -1)).toBe("2024-02-29");
    expect(shiftLedgerMonths("nope", -1)).toBe(null);
  });

  it("derives the series cutoff from today", () => {
    expect(payeeSeriesCutoff("2026-08-20")).toBe("2023-07-20");
  });
});

describe("mapPayeeSeries", () => {
  it("groups points by payee and sorts by date", () => {
    const mapped = mapPayeeSeries(
      table([
        ["2024-03-01", "Netflix", "-15.99", "USD"],
        ["2024-01-01", "Netflix", "-15.99", "USD"],
        ["2024-02-01", "Spotify", "-10.99", "USD"],
        ["2024-02-01", "Netflix", "-15.99", "USD"],
      ]),
    );
    expect([...mapped.keys()].sort()).toEqual(["Netflix", "Spotify"]);
    expect(mapped.get("Netflix")!.map((p) => p.date)).toEqual([
      "2024-01-01",
      "2024-02-01",
      "2024-03-01",
    ]);
  });

  it("resolves columns by name regardless of order", () => {
    const reordered = [
      { name: "currency", dtype: "str" },
      { name: "payee", dtype: "str" },
      { name: "txn_date", dtype: "date" },
      { name: "amount", dtype: "Decimal" },
    ];
    const mapped = mapPayeeSeries(
      table([["USD", "Netflix", "2024-01-01", "-15.99"]], reordered),
    );
    expect(mapped.get("Netflix")).toEqual([
      { date: "2024-01-01", currency: "USD", amount: -15.99 },
    ]);
  });

  it("sums same-day same-currency amounts for one payee", () => {
    const mapped = mapPayeeSeries(
      table([
        ["2024-12-31", "Corp", "100", "USD"],
        ["2024-12-31", "Corp", "50", "USD"],
        ["2024-12-31", "Corp", "-10", "EUR"],
      ]),
    );
    expect(mapped.get("Corp")).toEqual([
      { date: "2024-12-31", currency: "EUR", amount: -10 },
      { date: "2024-12-31", currency: "USD", amount: 150 },
    ]);
  });

  it("returns an empty map for null/missing columns/bad cells", () => {
    expect(mapPayeeSeries(null).size).toBe(0);
    expect(
      mapPayeeSeries(
        table(
          [["2024-01-01", "X", "-1", "USD"]],
          [
            { name: "txn_date", dtype: "date" },
            { name: "payee", dtype: "str" },
          ],
        ),
      ).size,
    ).toBe(0);
    expect(
      mapPayeeSeries(
        table([
          [null, "Netflix", "-1", "USD"],
          ["2024-01-01", "", "-1", "USD"],
          ["2024-01-01", "Netflix", "nope", "USD"],
          ["2024-01-01", "Netflix", "-1", null],
        ]),
      ).size,
    ).toBe(0);
  });
});

// w21/173: a payee that is only ever a transfer never entered the series,
// so it was never detected and a manual mark read "Not enough history".
describe("a payee that is only ever a transfer", () => {
  const WITH_ACCOUNT = [...TYPES, { name: "account", dtype: "str" }];
  const saturdays = [
    "2026-09-05",
    "2026-09-12",
    "2026-09-19",
    "2026-09-26",
    "2026-10-03",
    "2026-10-10",
    "2026-10-17",
  ];

  it("reads its debited legs, and is detected weekly", () => {
    const mapped = mapPayeeSeries(
      table(
        saturdays.map((date) => [
          date,
          "ATM Withdrawal",
          "100.00",
          "USD",
          "Assets:Cash",
        ]),
        WITH_ACCOUNT,
      ),
    );
    const series = mapped.get("ATM Withdrawal")!;
    expect(series.length).toBe(7);
    const verdict = detectRecurrence(series, "2026-10-21");
    expect(verdict?.cadence).toBe("weekly");
    expect(verdict?.typicalAmountByCurrency.USD).toBe(100);
    expect(verdict?.nextExpected).toBe("2026-10-24");
    // Its amount has no direction, so Merchants shows it unsigned
    // (w23-routine/318).
    expect(series.every((point) => point.transfer)).toBe(true);
    expect(verdict?.isTransfer).toBe(true);
  });

  it("keeps a payee's Expenses legs when it has them", () => {
    const mapped = mapPayeeSeries(
      table(
        [
          ["2026-10-01", "Grocer", "40.00", "USD", "Expenses:Food"],
          // A refund's debited cash leg is not the payee's spending.
          ["2026-10-02", "Grocer", "5.00", "USD", "Assets:Cash"],
        ],
        WITH_ACCOUNT,
      ),
    );
    expect(mapped.get("Grocer")!.map((p) => p.amount)).toEqual([40]);
    expect(mapped.get("Grocer")!.some((p) => p.transfer)).toBe(false);
  });

  // w21/334: one ATM fee (an Expenses leg) anywhere in the window made the
  // payee read money legs only, which left a one-event series.
  it("keeps the transfer series when a single fee leg is on file", () => {
    const rows = [
      ...saturdays.map((date) => [
        date,
        "QA SWEEP",
        "100.00",
        "USD",
        "Assets:Cash",
      ]),
      ["2026-07-03", "QA SWEEP", "2.50", "USD", "Expenses:Bank:Fees"],
      // And a fee on a day that also has a transfer.
      ["2026-10-10", "QA SWEEP", "2.50", "USD", "Expenses:Bank:Fees"],
    ];
    const series = mapPayeeSeries(table(rows, WITH_ACCOUNT)).get("QA SWEEP")!;
    expect(series.length).toBe(7);
    expect(series.every((point) => point.amount === 100)).toBe(true);
    const verdict = detectRecurrence(series, "2026-10-21");
    expect(verdict?.cadence).toBe("weekly");
    expect(verdict?.typicalAmountByCurrency.USD).toBe(100);
    expect(verdict?.isApproximate).toBe(false);
  });

  it("still prefers the money legs when they cover more days", () => {
    const rows = [
      ["2026-10-01", "Grocer", "40.00", "USD", "Expenses:Food"],
      ["2026-10-08", "Grocer", "45.00", "USD", "Expenses:Food"],
      ["2026-10-02", "Grocer", "5.00", "USD", "Assets:Cash"],
    ];
    expect(
      mapPayeeSeries(table(rows, WITH_ACCOUNT))
        .get("Grocer")!
        .map((p) => p.amount),
    ).toEqual([40, 45]);
  });

  it("asks for debited legs alongside the money legs", () => {
    const bql = buildPayeeSeriesBql("2023-07-20");
    expect(bql.includes(", account, cost_number, cost_currency WHERE")).toBe(
      true,
    );
    expect(bql.includes(" OR number > 0)")).toBe(true);
  });
});

// w23-routine/510: every paycheck debits a bank account and every mortgage
// payment debits the loan. Counted as transfers, those legs tied with the
// Income/Expenses legs, and one real transfer turned the payee into a transfer:
// a $1,836 payment read "~$293.04" and the salary left Recurring.
describe("a payee with Income/Expenses legs and a few transfers", () => {
  const WITH_ACCOUNT = [...TYPES, { name: "account", dtype: "str" }];
  type Leg = [date: string, amount: string, currency: string, account: string];
  const seriesOf = (legs: Leg[]) =>
    mapPayeeSeries(
      table(
        legs.map(([date, ...leg]) => [date, "Payee", ...leg]),
        WITH_ACCOUNT,
      ),
    ).get("Payee")!;
  const usd = (date: string, amount: string, account: string): Leg => [
    date,
    amount,
    "USD",
    account,
  ];

  const mortgage = [
    ["2026-09-01", "1839.41", "289.65"],
    ["2026-10-01", "1837.72", "291.34"],
    ["2026-11-01", "1836.02", "293.04"],
    ["2026-12-01", "1834.31", "294.75"],
  ].flatMap(([date, interest, principal]) => [
    usd(date!, interest!, "Expenses:Interest"),
    usd(date!, principal!, "Liabilities:Mortgage"),
  ]);
  const extraPrincipal = usd("2026-12-15", "500.00", "Liabilities:Mortgage");
  const salary = ["2026-09-24", "2026-10-24", "2026-11-24", "2026-12-24"];

  it("reads a lender as before after one extra principal payment", () => {
    const series = seriesOf([...mortgage, extraPrincipal]);
    expect(series).toEqual(seriesOf(mortgage));
    const verdict = detectRecurrence(series, "2026-12-24")!;
    expect(verdict.cadence).toBe("monthly");
    expect(verdict.typicalAmountByCurrency).toEqual({ USD: 1836.02 });
    expect(verdict.nextExpected).toBe("2027-01-01");
    expect(verdict.isTransfer).toBe(undefined);
  });

  it("reads a lender's interest when it is the smaller part", () => {
    const late = [
      ["2026-09-01", "43.99", "2085.07"],
      ["2026-10-01", "35.30", "2093.76"],
      ["2026-11-01", "26.57", "2102.49"],
      ["2026-12-01", "17.81", "2111.25"],
    ].flatMap(([date, interest, principal]) => [
      usd(date!, interest!, "Expenses:Interest"),
      usd(date!, principal!, "Liabilities:Mortgage"),
    ]);
    expect(
      seriesOf([...late, extraPrincipal]).map((point) => point.amount),
    ).toEqual([43.99, 35.3, 26.57, 17.81]);
  });

  it("reads an employer as before after one returned advance", () => {
    const paychecks = salary.flatMap((date) => [
      usd(date, "4000.00", "Assets:Bank:Checking"),
      usd(date, "-4000.00", "Income:Salary"),
    ]);
    const series = seriesOf([
      ...paychecks,
      usd("2026-12-15", "120.00", "Assets:Bank:Checking"),
    ]);
    expect(series).toEqual(seriesOf(paychecks));
    const verdict = detectRecurrence(series, "2026-12-24")!;
    expect(verdict.cadence).toBe("monthly");
    expect(verdict.typicalAmountByCurrency).toEqual({ USD: -4000 });
    expect(verdict.nextExpected).toBe("2027-01-24");
    expect(verdict.isTransfer).toBe(undefined);
  });

  it("reads a tenant's rent when the deposit is one month of it", () => {
    const series = seriesOf([
      usd("2026-08-20", "2300.00", "Assets:Bank:Checking"),
      ...salary.flatMap((date) => [
        usd(date, "2300.00", "Assets:Bank:Checking"),
        usd(date, "-2300.00", "Income:Rent"),
      ]),
      usd("2026-12-28", "2300.00", "Liabilities:Deposit"),
    ]);
    expect(series.map((point) => point.amount)).toEqual([
      -2300, -2300, -2300, -2300,
    ]);
  });

  it("reads a client's invoices, not the invoices and their payments", () => {
    const series = seriesOf(
      ["09", "10", "11"].flatMap((month) => [
        usd(`2026-${month}-01`, "6000.00", "Assets:Receivable"),
        usd(`2026-${month}-01`, "-6000.00", "Income:Consulting"),
        usd(`2026-${month}-20`, "6000.00", "Assets:Bank:Checking"),
      ]),
    );
    expect(series.map((point) => [point.date, point.amount])).toEqual([
      ["2026-09-01", -6000],
      ["2026-10-01", -6000],
      ["2026-11-01", -6000],
    ]);
  });

  it("reads a grocer's food, not the cash back it also gave alone", () => {
    const series = seriesOf([
      ...salary.flatMap((date) => [
        usd(date, "80.00", "Expenses:Food"),
        usd(date, "20.00", "Assets:Cash"),
      ]),
      usd("2026-12-15", "20.00", "Assets:Cash"),
    ]);
    expect(series.map((point) => point.amount)).toEqual([80, 80, 80, 80]);
  });

  const fridays = Array.from({ length: 12 }, (_, week) =>
    new Date(Date.UTC(2026, 9, 2 + 7 * week)).toISOString().slice(0, 10),
  );
  const withdrawals = (fees: number, cash: string) =>
    fridays.flatMap((date, i): Leg[] => [
      [date, "100.00", cash, "Assets:Cash"],
      ...(i < fees ? [usd(date, "2.50", "Expenses:Bank:Fees")] : []),
    ]);

  it("reads the cash withdrawn however many withdrawals carry a fee", () => {
    for (const cash of ["USD", "EUR"]) {
      for (let fees = 0; fees < 12; fees += 1) {
        const verdict = detectRecurrence(
          seriesOf(withdrawals(fees, cash)),
          "2026-12-24",
        )!;
        expect(verdict.cadence).toBe("weekly");
        expect(verdict.typicalAmountByCurrency).toEqual({ [cash]: 100 });
        expect(verdict.isTransfer).toBe(true);
      }
    }
  });

  // Nothing then tells the fee from a loan's interest, and the merchant's own
  // rows and total read the fee too.
  it("reads the fee when no withdrawal goes without one", () => {
    const verdict = detectRecurrence(
      seriesOf(withdrawals(12, "USD")),
      "2026-12-24",
    )!;
    expect(verdict.typicalAmountByCurrency).toEqual({ USD: 2.5 });
    expect(verdict.isTransfer).toBe(undefined);
  });
});

// w21/711: a fixed $500 a month into VTI read "Monthly · ~1.5625 VTI": the
// transfer series kept the shares bought, not the money paid. The rows are the
// engine's for the note's six buys.
describe("a payee that buys a holding at cost each month", () => {
  const WITH_COST = [
    ...TYPES,
    { name: "account", dtype: "str" },
    { name: "cost_number", dtype: "Decimal" },
    { name: "cost_currency", dtype: "str" },
  ];
  const buys = ["05", "06", "07", "08", "09", "10"].map((month, i) => [
    `2026-${month}-05`,
    "Vanguard",
    i % 2 ? "1.5625" : "1.6",
    "VTI",
    "Assets:Vanguard:VTI",
    i % 2 ? "320.00" : "312.50",
    "USD",
  ]);

  it("reads the money paid, steady, in its cost currency", () => {
    const series = mapPayeeSeries(table(buys, WITH_COST)).get("Vanguard")!;
    expect(series.map((point) => [point.currency, point.amount])).toEqual(
      buys.map(() => ["USD", 500]),
    );
    const verdict = detectRecurrence(series, "2026-10-21");
    expect(verdict?.cadence).toBe("monthly");
    expect(verdict?.typicalAmountByCurrency).toEqual({ USD: 500 });
    expect(verdict?.isApproximate).toBe(false);
  });

  it("reads the money paid when most of the buys carry a fee", () => {
    const fees = buys
      .slice(0, 5)
      .map(([date, payee]) => [
        date,
        payee,
        "1.00",
        "USD",
        "Expenses:Fees",
        null,
        null,
      ]);
    const series = mapPayeeSeries(table([...buys, ...fees], WITH_COST));
    expect(series.get("Vanguard")!.map((point) => point.amount)).toEqual(
      buys.map(() => 500),
    );
  });

  it("leaves a cash transfer and an Expenses leg as they were", () => {
    const series = mapPayeeSeries(
      table(
        [
          ["2026-10-01", "ATM", "100.00", "USD", "Assets:Cash", null, null],
          [
            "2026-10-02",
            "Shop",
            "5.00",
            "VTI",
            "Expenses:Gifts",
            "9.00",
            "USD",
          ],
        ],
        WITH_COST,
      ),
    );
    expect(series.get("ATM")).toEqual([
      { date: "2026-10-01", currency: "USD", amount: 100, transfer: true },
    ]);
    expect(series.get("Shop")).toEqual([
      { date: "2026-10-02", currency: "VTI", amount: 5 },
    ]);
  });
});

// w21/336: legs of one charge are summed, and the float sum made an unchanged
// price read "~".
describe("a steady price whose legs sum with float noise", () => {
  const WITH_ACCOUNT = [...TYPES, { name: "account", dtype: "str" }];

  it("sums split legs cleanly and is not approximate", () => {
    const rows: unknown[][] = [];
    for (let month = 1; month <= 7; month += 1) {
      rows.push([
        `2026-0${month}-05`,
        "Streamer",
        "11.87",
        "USD",
        "Expenses:Media",
      ]);
    }
    for (const month of [8, 9, 10]) {
      rows.push([
        `2026-${String(month).padStart(2, "0")}-05`,
        "Streamer",
        "10.99",
        "USD",
        "Expenses:Media",
      ]);
      rows.push([
        `2026-${String(month).padStart(2, "0")}-05`,
        "Streamer",
        "0.88",
        "USD",
        "Expenses:Media:Tax",
      ]);
    }
    const series = mapPayeeSeries(table(rows, WITH_ACCOUNT)).get("Streamer")!;
    expect(series.map((point) => point.amount).slice(-3)).toEqual([
      11.87, 11.87, 11.87,
    ]);
    const verdict = detectRecurrence(series, "2026-10-21");
    expect(verdict?.cadence).toBe("monthly");
    expect(verdict?.typicalAmountByCurrency.USD).toBe(11.87);
    expect(verdict?.isApproximate).toBe(false);
  });
});
