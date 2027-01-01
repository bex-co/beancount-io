import { type ReactNode } from "react";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DataSeries } from "../../lib/overview-utils";
import { renderInLedger, rows, table } from "./overview-chart-test-utils";
import { MonthHeroChart } from "../month-hero-chart";
import { NetWorthCard } from "../net-worth-card";

/**
 * w31-routine/788: 9,000 EUR and 500 USD, exchanged in April, draw 500, 500,
 * 500, 10,400 on a line in USD. The note under the chart names the euros for
 * the whole year; the month a reader points at did not, so its "500.00 USD" and
 * April's 10,400 read as a gain of 9,900.
 */
let captured: Record<string, unknown> | undefined;
vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: Record<string, unknown> }) => {
    captured = option;
    return <div data-testid="chart" />;
  },
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useHydrated: () => true,
}));
vi.mock("@/common/hooks/use-url-view", () => ({
  useUrlView: () => ["chart", vi.fn()],
}));
afterEach(() => {
  cleanup();
  captured = undefined;
});

const netWorth: DataSeries = [
  { date: "2026-02-28", balance: { USD: "500", EUR: "9000.00", VACHR: "0" } },
  { date: "2026-03-31", balance: { USD: "500", EUR: "9000.00" } },
  { date: "2026-04-30", balance: { USD: "10400.00" } },
];
const dates = netWorth.map(({ date }) => date);
const quiet = dates.map((date) => ({ date, balance: {}, accountBalances: {} }));

type Option = {
  series: Array<{
    data: number[];
    tooltip: { valueFormatter: (value: unknown, dataIndex: number) => string };
  }>;
};
async function hovers(chart: ReactNode, language = "en") {
  await renderInLedger(chart, language);
  if (!captured) throw new Error("chart was not rendered");
  const [{ data, tooltip }] = (captured as Option).series;
  return data.map((value, index) => tooltip.valueFormatter(value, index));
}
const hero = (
  <MonthHeroChart
    dates={dates}
    selectedDate={dates[2]}
    onSelectDate={vi.fn()}
    dataThrough={dates[2]}
    income={quiet}
    expenses={quiet}
    netWorth={netWorth}
    primaryCurrency="USD"
  />
);
const card = (data: DataSeries) => (
  <NetWorthCard
    ledgerOwner="owner"
    ledgerName="book"
    valuation={null}
    data={data}
    primaryCurrency="USD"
    today={data[data.length - 1].date}
  />
);

describe("a month whose net worth leaves money out", () => {
  it("names it where the year's chart is pointed at, and later months nothing", async () => {
    expect(await hovers(hero)).toEqual([
      "500.00 USD · 9,000.00 EUR",
      "500.00 USD · 9,000.00 EUR",
      "10,400.00 USD",
    ]);
  });

  it("joins the amounts as Persian joins a line's parts", async () => {
    const [february] = await hovers(hero, "fa");
    expect(february).toMatch(/USD، .*EUR$/);
  });

  it("names it in the chart's table", async () => {
    await hovers(hero);
    const worth = rows(await table("Net Worth", "Period data")).map(
      ([date, amount]) => [date, amount],
    );
    expect(worth).toEqual([
      ["2026-02-28", "500.00 USD9,000.00 EUR"],
      ["2026-03-31", "500.00 USD9,000.00 EUR"],
      ["2026-04-30", "10,400.00 USD"],
    ]);
  });

  it("names it on the Net Worth card's own line", async () => {
    expect(await hovers(card(netWorth))).toEqual([
      "500.00 USD · 9,000.00 EUR",
      "500.00 USD · 9,000.00 EUR",
      "10,400.00",
    ]);
  });

  it("names it under the change from that month, which counts the exchange", async () => {
    await renderInLedger(card(netWorth));
    const change = screen.getByText("from previous month").parentElement;
    expect(change).toHaveTextContent("+9,900.00 USD · +1,980%");
    expect(change?.lastElementChild).toHaveTextContent(
      /^Mar 2026 · Not in total · 9,000\.00 EUR$/,
    );
  });

  it.each([
    ["the month shown still leaves the euros out", netWorth.slice(0, 2)],
    [
      "both months are complete",
      [
        { date: "2026-03-31", balance: { USD: "9500" } },
        { date: "2026-04-30", balance: { USD: "10400" } },
      ],
    ],
  ])("says nothing of the month before when %s", async (_name, data) => {
    await renderInLedger(card(data));
    const change = screen.getByText("from previous month").parentElement;
    expect(change).not.toHaveTextContent("Not in total");
  });
});
