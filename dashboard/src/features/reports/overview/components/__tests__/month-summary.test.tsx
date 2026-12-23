import type { ReactNode } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { chevronDirections } from "@/test/tailwind";
import { MonthSummary } from "../month-summary";
import { useOverviewMonth } from "../../hooks/use-overview-month";
import type { DataSeries, IntervalDataSeries } from "../../lib/overview-utils";

// Real English, plurals included: the summary's sentences are the subject.
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.mock("@/common/hooks/use-url-view", async () => {
  const { useState } = await import("react");
  return {
    useUrlView: (_from: string, views: string[], fallback: string) => {
      const [choice, setChoice] = useState("");
      return [views.includes(choice) ? choice : fallback, setChoice];
    },
  };
});
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => <div data-testid="echarts-mock" />,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: {} } }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));

/** The page's wiring in miniature: the month hook picks, the summary tells. */
function Summary({
  income,
  expenses,
  dataThrough,
  today,
  netWorth = [],
}: {
  income: IntervalDataSeries;
  expenses: IntervalDataSeries;
  /** The ledger's newest transaction with no filter, as the page reads it. */
  dataThrough: string;
  today: string;
  netWorth?: DataSeries;
}) {
  const month = useOverviewMonth({
    income,
    expenses,
    preferActiveMonth: false,
    dataThrough,
    today,
    fiscalYearEnd: undefined,
  });
  if (!month.selectedDate) return null;
  return (
    <MonthSummary
      dates={month.dates}
      selectedDate={month.selectedDate}
      onSelectDate={month.setSelectedDate}
      dataThrough={dataThrough}
      income={income}
      expenses={expenses}
      netWorth={netWorth}
      primaryCurrency="USD"
      today={today}
    />
  );
}

async function renderSummary(ui: ReactNode) {
  const localization = createLocalization();
  await localization.changeLanguage("en");
  return render(
    <LocalizationProvider localization={localization}>
      {ui}
    </LocalizationProvider>,
  );
}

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

describe("the month summary", () => {
  const year = months("2026-01", "2026-09");
  const flow = (amounts: Record<string, number>) =>
    year.map((date) => ({
      date,
      balance: { USD: amounts[date.slice(0, 7)] ?? 0 },
      accountBalances: {},
    }));
  const income = flow(
    Object.fromEntries(year.map((date) => [date.slice(0, 7), -1000])),
  );
  const expenses = flow({
    "2026-07": 1200,
    "2026-08": 250,
    "2026-09": 100,
  });
  /** What is announced when the month changes. */
  const summary = () =>
    document.querySelector("[aria-live=polite]")?.textContent ?? "";

  it("names the month and makes no claim about it", async () => {
    await renderSummary(
      <Summary
        income={income}
        expenses={expenses}
        dataThrough="2026-09-30"
        today="2026-10-02"
      />,
    );
    expect(summary()).toBe("September 2026");
    // No sentence reads the month for the reader: not "you kept", not a run
    // of months, for anyone's ledger.
    expect(document.body.textContent).not.toMatch(/\bkept\b|running|came in/i);
  });

  it("marks a month still running with how far its data reaches", async () => {
    await renderSummary(
      <Summary
        income={income}
        expenses={expenses}
        dataThrough="2026-09-10"
        today="2026-09-10"
      />,
    );
    expect(summary()).toBe("September 2026 · through 2026-09-10");
  });

  it("opens a ledger that stopped long ago on its last whole month, and says when it stopped", async () => {
    await renderSummary(
      <Summary
        income={income}
        expenses={expenses}
        dataThrough="2026-09-08"
        today="2035-11-10"
      />,
    );
    expect(summary()).toBe("August 2026Last entry 2026-09-08 (9 years ago)");
  });

  // A past Time filter: its intervals narrow to the filter, as the page's own
  // read does, while the ledger's data runs on past it.
  const spring = months("2026-01", "2026-05");
  const springFlow = (amounts: Record<string, number>) =>
    spring.map((date) => ({
      date,
      balance: { USD: amounts[date.slice(0, 7)] ?? 0 },
      accountBalances: {},
    }));
  const springIncome = springFlow(
    Object.fromEntries(spring.map((date) => [date.slice(0, 7), -1000])),
  );

  it("does not call a filtered view of an active ledger dormant (w5/1149)", async () => {
    await renderSummary(
      <Summary
        income={springIncome}
        expenses={springFlow({ "2026-05": 1200 })}
        dataThrough="2026-09-30"
        today="2026-10-02"
      />,
    );
    expect(summary()).toBe("May 2026");
    expect(document.body.textContent).not.toMatch(/Last entry/);
  });

  it("names the ledger's real last entry on a filtered dormant ledger (w5/1149)", async () => {
    await renderSummary(
      <Summary
        income={springIncome}
        expenses={springFlow({ "2026-05": 1200 })}
        dataThrough="2026-06-15"
        today="2027-01-01"
      />,
    );
    expect(document.body.textContent).toMatch(/Last entry 2026-06-15/);
  });

  it("steps the month from the dateline", async () => {
    const user = userEvent.setup();
    await renderSummary(
      <Summary
        income={income}
        expenses={expenses}
        dataThrough="2026-09-30"
        today="2026-10-02"
      />,
    );
    expect(screen.getByRole("group", { name: "Month shown" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Next" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Previous" }));
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(summary()).toBe("July 2026");
  });

  it("takes the first month step after the server-rendered arrows hydrate", async () => {
    const user = userEvent.setup();
    const localization = createLocalization();
    await localization.changeLanguage("en");
    const ui = (
      <LocalizationProvider localization={localization}>
        <Summary
          income={income}
          expenses={expenses}
          dataThrough="2026-09-30"
          today="2026-10-02"
        />
      </LocalizationProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    const stepper = within(
      within(container).getByRole("group", { name: "Month shown" }),
    );
    const previous = stepper.getByRole("button", { name: "Previous" });
    const next = stepper.getByRole("button", { name: "Next" });
    expect(previous).toBeDisabled();
    expect(next).toBeDisabled();

    const onRecoverableError = vi.fn();
    document.body.appendChild(container);
    render(ui, { container, hydrate: true, onRecoverableError });
    expect(previous).toBeEnabled();
    expect(next).toBeEnabled();
    expect(next).toHaveAttribute("aria-disabled", "true");
    await user.click(previous);
    expect(summary()).toBe("August 2026");
    expect(next).not.toHaveAttribute("aria-disabled");
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("points the month stepper outward in both directions", async () => {
    await renderSummary(
      <Summary
        income={income}
        expenses={expenses}
        dataThrough="2026-09-30"
        today="2026-10-02"
      />,
    );
    const stepper = within(screen.getByRole("group", { name: "Month shown" }));
    const previous = stepper.getByRole("button", { name: "Previous" });
    const next = stepper.getByRole("button", { name: "Next" });

    expect(await chevronDirections(previous.querySelector("svg")!)).toEqual({
      ltr: "left",
      rtl: "right",
    });
    expect(await chevronDirections(next.querySelector("svg")!)).toEqual({
      ltr: "right",
      rtl: "left",
    });
  });

  it("points Period data toward the inline end when closed and down when open", async () => {
    await renderSummary(
      <Summary
        income={income}
        expenses={expenses}
        dataThrough="2026-09-30"
        today="2026-10-02"
      />,
    );
    const disclosure = screen.getByText("Period data");
    const arrow = disclosure.querySelector("svg")!;

    expect(await chevronDirections(arrow)).toEqual({
      ltr: "right",
      rtl: "left",
    });
    await userEvent.click(disclosure);
    expect(await chevronDirections(arrow)).toEqual({
      ltr: "down",
      rtl: "down",
    });
  });

  it("keeps the operating currency and names the omitted units as the month changes", async () => {
    const user = userEvent.setup();
    const dates = year.slice(-3);
    await renderSummary(
      <Summary
        income={[
          { date: dates[0], balance: {}, accountBalances: {} },
          { date: dates[1], balance: { EUR: "-12.00" }, accountBalances: {} },
          { date: dates[2], balance: {}, accountBalances: {} },
        ]}
        expenses={[
          { date: dates[2], balance: { GBP: "23.00" }, accountBalances: {} },
        ]}
        netWorth={[
          { date: dates[0], balance: { USD: "31300.00", EUR: "5200.00" } },
          { date: dates[1], balance: { USD: "61300.00", EUR: "5291.00" } },
          { date: dates[2], balance: { USD: "61300.00", BTC: "2" } },
        ]}
        dataThrough="2026-09-30"
        today="2026-10-02"
      />,
    );
    await user.click(screen.getByText("Period data"));
    const august = within(screen.getByRole("row", { name: /2026-08-31/ }));
    const note =
      "Amounts are shown in USD. Balances in BTC, EUR, GBP are not included.";
    const expectUsd = () => {
      expect(august.getByText("61,300.00 USD")).toBeVisible();
      expect(screen.getByText(note)).toBeVisible();
    };

    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(summary()).toBe("August 2026");
    expectUsd();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(summary()).toBe("July 2026");
    expectUsd();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(summary()).toBe("September 2026");
    expectUsd();
  });

  it("draws a single held currency without a scope note", async () => {
    const date = year[8];
    await renderSummary(
      <Summary
        income={[{ date, balance: {}, accountBalances: {} }]}
        expenses={[]}
        netWorth={[{ date, balance: { EUR: "5671.00" } }]}
        dataThrough={date}
        today="2026-10-02"
      />,
    );
    await userEvent.click(screen.getByText("Period data"));
    expect(screen.getByText("5,671.00 EUR")).toBeVisible();
    expect(screen.queryByText(/Amounts are shown in/)).toBeNull();
  });

  it("keeps keyboard focus on either arrow after reaching its limit", async () => {
    const user = userEvent.setup();
    await renderSummary(
      <Summary
        income={income.slice(-2)}
        expenses={expenses.slice(-2)}
        dataThrough="2026-09-30"
        today="2026-10-02"
      />,
    );
    const stepper = within(screen.getByRole("group", { name: "Month shown" }));
    const previous = stepper.getByRole("button", { name: "Previous" });
    const next = stepper.getByRole("button", { name: "Next" });

    previous.focus();
    await user.keyboard("{Enter}");
    expect(previous).toHaveFocus();
    expect(previous).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(summary()).toBe("August 2026");

    await user.tab();
    expect(next).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(summary()).toBe("September 2026");
  });
});
