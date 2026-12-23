import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FormattedAmounts } from "../formatted-amounts";
import { MoneyMovementSection } from "../money-movement-section";
import { MonthSummary } from "../month-summary";
import { NetWorthCard } from "../net-worth-card";
import type { DataSeries, IntervalDataSeries } from "../../lib/overview-utils";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/common/hooks/use-url-view", () => ({
  useUrlView: (_from: string, _views: string[], fallback: string) => [
    fallback,
    vi.fn(),
  ],
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: {} } }),
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => <div data-testid="overview-chart" />,
}));

// Web translators replace React's text nodes with their own wrapped copy.
// Keep the words the same to isolate the DOM change from translation quality.
function wrapTextForTranslation(container: HTMLElement) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const outer = document.createElement("font");
    const inner = document.createElement("font");
    inner.textContent = node.data;
    outer.append(inner);
    node.replaceWith(outer);
  }
}

const june = "2017-06-30";
const july = "2017-07-31";
const august = "2017-08-31";
const dataThrough = "2017-08-25";
const dates = [june, july, august];
const netWorth: DataSeries = [
  { date: june, balance: { USD: "111164.11" } },
  { date: july, balance: { USD: "113444.87" } },
  { date: august, balance: { USD: "115457.98" } },
];
const income: IntervalDataSeries = [
  { date: june, balance: { USD: -6000 }, accountBalances: {} },
  { date: july, balance: { USD: -7100.25 }, accountBalances: {} },
  { date: august, balance: { USD: -9011, EUR: -80 }, accountBalances: {} },
];
const expenses: IntervalDataSeries = [
  { date: june, balance: { USD: 800 }, accountBalances: {} },
  { date: july, balance: { USD: 910 }, accountBalances: {} },
  { date: august, balance: { USD: 1150 }, accountBalances: {} },
];
const ledger = {
  ledgerOwner: "open_ledger",
  ledgerName: "example",
  primaryCurrency: "USD",
};
const today = "2017-09-01";

it("updates the translated month label and leaves the focused arrow and chart in place", () => {
  const summary = (selectedDate: string) => (
    <MonthSummary
      dates={dates}
      selectedDate={selectedDate}
      onSelectDate={vi.fn()}
      dataThrough={dataThrough}
      income={income}
      expenses={expenses}
      netWorth={netWorth}
      primaryCurrency="USD"
      today={today}
    />
  );
  const { container, rerender } = render(summary(august));
  const stepper = screen.getByRole("group", { name: "Month shown" });
  const previous = within(stepper).getByRole("button", { name: "Previous" });
  const chart = screen.getByTestId("overview-chart");
  expect(stepper).toHaveTextContent("August 2017");
  previous.focus();
  wrapTextForTranslation(container);

  rerender(summary(july));

  expect(stepper).toHaveTextContent("July 2017");
  expect(stepper).not.toHaveTextContent("August 2017");
  expect(within(stepper).getByRole("button", { name: "Previous" })).toBe(
    previous,
  );
  expect(previous).toHaveFocus();
  expect(screen.getByTestId("overview-chart")).toBe(chart);
});

it("updates both parts of the translated headline and the whole change", () => {
  const card = (selectedDate: string) => (
    <NetWorthCard
      {...ledger}
      data={netWorth}
      today={today}
      selectedDate={selectedDate}
      dataThrough={dataThrough}
    />
  );
  const { container, rerender } = render(card(august));
  const headline = () =>
    container.querySelector("p.tabular-nums [aria-hidden=true]");
  const chart = screen.getByTestId("overview-chart");
  expect(headline()).toHaveTextContent("115,457.98");
  wrapTextForTranslation(container);

  rerender(card(july));

  expect(headline()).toHaveTextContent("113,444.87");
  expect(container).toHaveTextContent(/\+2,280\.76 USD\s*· \+2\.1%/u);
  expect(container).not.toHaveTextContent("2,013.11");
  expect(screen.getByTestId("overview-chart")).toBe(chart);
});

it("updates translated movement totals and removes the other unit safely", () => {
  const movement = (selectedDate: string) => (
    <MoneyMovementSection
      {...ledger}
      income={income}
      expenses={expenses}
      dates={dates}
      selectedDate={selectedDate}
      onSelectDate={vi.fn()}
      timeFilter={selectedDate.slice(0, 7)}
      dataThrough={dataThrough}
    />
  );
  const { container, rerender } = render(movement(august));
  expect(container).toHaveTextContent("9,011.00 USD");
  expect(container).toHaveTextContent("80.00 EUR");
  wrapTextForTranslation(container);

  rerender(movement(july));

  expect(container).toHaveTextContent("July 2017");
  expect(container).toHaveTextContent("7,100.25 USD");
  expect(container).toHaveTextContent("910.00 USD");
  expect(container).not.toHaveTextContent("80.00 EUR");
});

it("updates the translated sign and figure even when the unit is visually hidden", () => {
  const amount = (value: number) => (
    <FormattedAmounts
      amounts={[{ currency: "USD", value }]}
      showPositiveSign
      quietUnit="USD"
    />
  );
  const { container, rerender } = render(amount(125.5));
  wrapTextForTranslation(container);
  rerender(amount(-200.75));

  expect(container).toHaveTextContent("-200.75 USD");
  expect(container.querySelector(".sr-only")).toHaveTextContent("USD");
});
