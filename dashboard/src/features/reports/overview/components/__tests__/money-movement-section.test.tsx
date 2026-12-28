import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { MoneyMovementSection } from "../money-movement-section";
import { MonthSummary } from "../month-summary";
import { useOverviewMonth } from "../../hooks/use-overview-month";
import type { IntervalDataSeries } from "../../lib/overview-utils";

const searchParams = vi.hoisted(() => ({ account: "", filter: "", time: "" }));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({ searchParams }),
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => <div data-testid="echarts-mock" />,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: {} } }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    title,
  }: {
    children: React.ReactNode;
    title?: string;
  }) => <a title={title}>{children}</a>,
}));
vi.mock("@/common/hooks/use-url-view", async () => {
  const { useState } = await import("react");
  return {
    useUrlView: (_from: string, views: string[], fallback: string) => {
      const [choice, setChoice] = useState("");
      return [views.includes(choice) ? choice : fallback, setChoice];
    },
  };
});

/**
 * The page's wiring in miniature: the month hook chooses the month, the
 * summary steps it, and the section follows.
 */
function Section({
  income,
  expenses,
  preferActiveMonth = false,
  dataThrough = "2099-12-31",
  today = "2099-12-31",
  netWorth = [],
  ...rest
}: typeof props & {
  preferActiveMonth?: boolean;
  dataThrough?: string;
  today?: string;
  netWorth?: Array<{ date: string; balance: Record<string, unknown> }>;
}) {
  const month = useOverviewMonth({
    income,
    expenses,
    preferActiveMonth,
    dataThrough,
    today,
    fiscalYearEnd: undefined,
  });
  return (
    <>
      {month.selectedDate && (
        <MonthSummary
          dates={month.dates}
          selectedDate={month.selectedDate}
          onSelectDate={month.setSelectedDate}
          dataThrough={dataThrough}
          income={income}
          expenses={expenses}
          netWorth={netWorth}
          primaryCurrency={rest.primaryCurrency}
          today={today}
        />
      )}
      <MoneyMovementSection
        {...rest}
        income={income}
        expenses={expenses}
        dates={month.dates}
        selectedDate={month.selectedDate}
        onSelectDate={month.setSelectedDate}
        timeFilter={month.timeFilter}
        dataThrough={dataThrough}
      />
    </>
  );
}

const props: {
  income: IntervalDataSeries;
  expenses: IntervalDataSeries;
  primaryCurrency: string;
  ledgerOwner: string;
  ledgerName: string;
} = {
  income: [{ date: "2026-04-30", balance: { USD: -100 }, accountBalances: {} }],
  expenses: [
    { date: "2026-05-31", balance: { USD: 15 }, accountBalances: {} },
    { date: "2027-01-31", balance: { USD: 0 }, accountBalances: {} },
  ],
  primaryCurrency: "USD",
  ledgerOwner: "open_ledger",
  ledgerName: "stock-example",
};

beforeEach(() =>
  Object.assign(searchParams, { account: "", filter: "", time: "" }),
);

it("lets movement cards grow and overflow across printed page breaks", async () => {
  render(<Section {...props} />);
  const panel = screen
    .getByRole("heading", { name: "Money out" })
    .closest('[data-slot="card"]')!;
  const rules = parseRules(await compileAppCss([...panel.classList]));
  expect(rules.get("print:h-auto") ?? "").toMatch(
    /@media print\s*\{\s*height: auto;/,
  );
  expect(rules.get("print:overflow-visible") ?? "").toMatch(
    /@media print\s*\{\s*overflow: visible;/,
  );
});

describe("public money-movement default", () => {
  it("shows the latest activity and preserves an explicitly selected empty month", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Section {...props} preferActiveMonth />);
    expect(screen.getAllByText("May 2026")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getAllByText("January 2027")).toHaveLength(2);
    rerender(<Section {...props} preferActiveMonth />);
    expect(screen.getAllByText("January 2027")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getAllByText("May 2026")).toHaveLength(2);
  });

  it("preserves the workspace default for writers and private ledgers", () => {
    render(<Section {...props} />);
    expect(screen.getAllByText("January 2027")).toHaveLength(2);
  });

  it("falls back to the final supplied interval when every amount is zero", () => {
    render(
      <Section
        {...props}
        income={[]}
        expenses={[
          { date: "2027-01-31", balance: { USD: 0 }, accountBalances: {} },
        ]}
        preferActiveMonth
      />,
    );
    expect(screen.getAllByText("January 2027")).toHaveLength(2);
    expect(
      screen.getAllByText("No money movement for this period."),
    ).toHaveLength(2);
  });
});

/** Month-end interval dates from `first` through `last` (YYYY-MM). */
function months(first: string, last: string) {
  const dates: string[] = [];
  let [year, month] = first.split("-").map(Number);
  for (;;) {
    dates.push(new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10));
    if (`${year}-${String(month).padStart(2, "0")}` === last) return dates;
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
}

/** The synthetic ledger: activity through August 2026, nothing after. */
function series(dates: string[], activeMonth?: string) {
  const point = (date: string, amount: number) => ({
    date,
    balance: date.startsWith(activeMonth ?? "none") ? { USD: amount } : {},
    accountBalances: {},
  });
  return {
    income: dates.map((date) => point(date, -4000)),
    expenses: dates.map((date) => point(date, 2095.6)),
  };
}

describe("filtered money-movement default on 2026-10-15", () => {
  const date = { today: "2026-10-15", dataThrough: "2026-10-15" };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 9, 15, 12));
  });
  afterEach(() => vi.useRealTimers());

  it.each(["2026", "year", "2026-07 - 2026-12"])(
    "time=%s opens on the latest active month, not a future one",
    (time) => {
      const window =
        time === "2026-07 - 2026-12"
          ? ["2026-07", "2026-12"]
          : ["2026-01", "2026-12"];
      Object.assign(searchParams, { time });
      render(
        <Section
          {...props}
          {...date}
          {...series(months(window[0], window[1]), "2026-08")}
        />,
      );
      expect(screen.getAllByText("August 2026")).toHaveLength(2);
      expect(screen.queryByText("December 2026")).toBeNull();
    },
  );

  it.each([{ account: "Expenses:Fees" }, { filter: "payee:Broker" }])(
    "applies the same default to %j",
    (filter) => {
      Object.assign(searchParams, filter);
      render(
        <Section
          {...props}
          {...date}
          {...series(months("2026-01", "2026-12"), "2026-08")}
        />,
      );
      expect(screen.getAllByText("August 2026")).toHaveLength(2);
    },
  );

  it("opens a selection with no activity on its last month that has begun", () => {
    Object.assign(searchParams, { time: "year" });
    render(
      <Section
        {...props}
        {...date}
        {...series(months("2026-01", "2026-12"))}
      />,
    );
    expect(screen.getAllByText("October 2026")).toHaveLength(2);
    expect(
      screen.getAllByText("No money movement for this period."),
    ).toHaveLength(2);
  });

  it("keeps a wholly future selection's empty state", () => {
    Object.assign(searchParams, { time: "2030" });
    render(
      <Section
        {...props}
        {...date}
        {...series(months("2030-01", "2030-12"))}
      />,
    );
    expect(screen.getAllByText("December 2030")).toHaveLength(2);
    expect(
      screen.getAllByText("No money movement for this period."),
    ).toHaveLength(2);
  });
});

/**
 * The cards' average footers read the exact means (w4/1029): a 0.003 BTC
 * monthly income averaged to 0 once rounded to cents, and 9007199254740993
 * USD became …992. The real snapshot, formatter and translations run.
 */
describe("Money movement averages", () => {
  const quarter = (balance: Record<string, string>) =>
    ["2026-01-31", "2026-02-28", "2026-03-31"].map((date) => ({
      date,
      balance,
      accountBalances: {},
    }));

  it.each([
    { series: "expenses", label: "Money out", sign: 1, currency: "USD" },
    { series: "income", label: "Money in", sign: -1, currency: "USD" },
    { series: "expenses", label: "Money out", sign: 1, currency: "EUR" },
  ] as const)(
    "compares a recorded zero in $label with its $currency average",
    ({ series, label, sign, currency }) => {
      const points = [
        ...quarter({ [currency]: String(50 * sign) }),
        {
          date: "2026-04-30",
          balance: {},
          accountBalances: {
            [series === "income" ? "Income:Salary" : "Expenses:Food"]: {},
          },
        },
      ];
      render(
        <Section
          {...props}
          income={series === "income" ? points : []}
          expenses={series === "expenses" ? points : []}
        />,
      );
      const card = (name: string) =>
        screen
          .getByRole("heading", { name })
          .closest<HTMLElement>('[data-slot="card"]')!;
      const recorded = within(card(label));
      expect(recorded.getByText(`0.00 ${currency}`)).toBeVisible();
      expect(
        recorded.getByText("3-month average").parentElement,
      ).toHaveTextContent(`50.00 ${currency}`);
      expect(recorded.getByText("100% below")).toBeVisible();
      const absent = within(
        card(label === "Money in" ? "Money out" : "Money in"),
      );
      expect(absent.getByText("—")).toBeVisible();
      expect(absent.queryByText(/month average/)).toBeNull();
    },
  );

  it.each([
    {
      pastIncome: "-100.00",
      currentIncome: "50.00",
      average: "100.00 USD",
      total: "-50.00 USD",
      verdict: null,
    },
    {
      pastIncome: "100.00",
      currentIncome: "-50.00",
      average: "-100.00 USD",
      total: "50.00 USD",
      verdict: null,
    },
    {
      pastIncome: "-100.00",
      currentIncome: "-50.00",
      average: "100.00 USD",
      total: "50.00 USD",
      verdict: "50% below",
    },
    {
      pastIncome: "100.00",
      currentIncome: "50.00",
      average: "-100.00 USD",
      total: "-50.00 USD",
      verdict: "50% above",
    },
  ])(
    "compares income of $total with an average of $average",
    ({ pastIncome, currentIncome, average, total, verdict }) => {
      render(
        <Section
          {...props}
          income={[
            ...quarter({ USD: pastIncome }),
            {
              date: "2026-04-30",
              balance: { USD: currentIncome },
              accountBalances: {},
            },
          ]}
          expenses={[]}
        />,
      );
      const moneyIn = screen
        .getByRole("heading", { name: "Money in" })
        .closest<HTMLElement>('[data-slot="card"]')!;
      const averageRow =
        within(moneyIn).getByText("3-month average").parentElement!;
      expect(within(moneyIn).getByText(total)).toBeVisible();
      expect(averageRow).toHaveTextContent(average);
      if (verdict) expect(within(averageRow).getByText(verdict)).toBeVisible();
      else expect(averageRow).not.toHaveTextContent(/% (above|below)/);
    },
  );

  it("shows a commodity's small averages beside the USD ones", () => {
    render(
      <Section
        {...props}
        income={quarter({ BTC: "-0.003", USD: "-3.00" })}
        expenses={quarter({ BTC: "0.001", USD: "1.00" })}
      />,
    );
    const text = document.body.textContent ?? "";
    expect(screen.getAllByText("March 2026").length).toBeGreaterThan(0);
    expect(text).toContain("0.003 BTC");
    expect(text).toContain("0.001 BTC");
    expect(text).not.toMatch(/[+−-]?0 BTC/);
  });

  it("keeps every digit of a whole-unit average", () => {
    render(
      <Section
        {...props}
        income={quarter({ USD: "-9007199254740993" })}
        expenses={quarter({ USD: "2.00" })}
      />,
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("9,007,199,254,740,993.00 USD");
    expect(text).not.toContain("9,007,199,254,740,992.00");
  });
});

/**
 * The cards' top rows are what moved money their way, each a share of their
 * sum (w5/1271): a −12.00 USD Groceries refund was listed under Top spending
 * at 35.8% of a 33.50 USD Money out, and Restaurants held at 100%.
 */
describe("Top spending and Top sources leave refunds out", () => {
  const november = (
    balance: Record<string, string>,
    accountBalances: Record<string, Record<string, string>>,
  ): IntervalDataSeries => [{ date: "2026-11-30", balance, accountBalances }];
  const salary = november(
    { USD: "-100.00" },
    { "Income:Salary": { USD: "-100.00" } },
  );
  const card = (heading: "Money in" | "Money out") =>
    screen
      .getByRole("heading", { name: heading })
      .closest<HTMLElement>('[data-slot="card"]')!;
  /** The card's top rows: each account beside its amount and share. */
  const topRows = (heading: "Money in" | "Money out") =>
    Array.from(card(heading).querySelectorAll("a[title]"), (row) => [
      row.getAttribute("title"),
      row.lastElementChild?.textContent,
    ]);

  it("lists the spending alone at 100% under the net Money out", () => {
    render(
      <Section
        {...props}
        income={salary}
        expenses={november(
          { USD: "33.50" },
          {
            "Expenses:Food:Restaurants": { USD: "45.50" },
            "Expenses:Food:Groceries": { USD: "-12.00" },
          },
        )}
      />,
    );
    expect(screen.getAllByText("November 2026").length).toBeGreaterThan(0);
    expect(card("Money out").textContent).toContain("33.50 USD");
    expect(topRows("Money out")).toEqual([
      ["Expenses:Food:Restaurants", "45.50 USD100%"],
    ]);
  });

  it("keeps a month without refunds as it was", () => {
    render(
      <Section
        {...props}
        income={salary}
        expenses={november(
          { USD: "65.50" },
          {
            "Expenses:Food:Restaurants": { USD: "45.50" },
            "Expenses:Food:Groceries": { USD: "20.00" },
          },
        )}
      />,
    );
    expect(topRows("Money out")).toEqual([
      ["Expenses:Food:Restaurants", "45.50 USD69.5%"],
      ["Expenses:Food:Groceries", "20.00 USD30.5%"],
    ]);
  });

  it("shows no movement when the month's only spending is a refund", () => {
    render(
      <Section
        {...props}
        income={salary}
        expenses={november(
          { USD: "-12.00" },
          { "Expenses:Food:Groceries": { USD: "-12.00" } },
        )}
      />,
    );
    expect(topRows("Money out")).toEqual([]);
    expect(card("Money out").textContent).toContain(
      "No money movement for this period.",
    );
    expect(card("Money out").textContent).not.toContain("%");
  });

  it("leaves a reversed income out of Top sources", () => {
    render(
      <Section
        {...props}
        income={november(
          { USD: "-420.00" },
          {
            "Income:Salary": { USD: "-400.00" },
            "Income:Interest": { USD: "-100.00" },
            "Income:Bonus": { USD: "80.00" },
          },
        )}
        expenses={november(
          { USD: "10.00" },
          { "Expenses:Fees": { USD: "10.00" } },
        )}
      />,
    );
    expect(card("Money in").textContent).toContain("420.00 USD");
    expect(topRows("Money in")).toEqual([
      ["Income:Salary", "400.00 USD80%"],
      ["Income:Interest", "100.00 USD20%"],
    ]);
  });
});
