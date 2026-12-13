import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EChartsOption, LineSeriesOption } from "echarts";
import { textContrast } from "@/test/contrast";
import { NetWorthCard } from "../net-worth-card";
import { MonthHeroChart } from "../month-hero-chart";
import type { DataSeries } from "../../lib/overview-utils";
import type { NetWorthValuation } from "../../lib/net-worth-valuation";

// ECharts renders to canvas, which jsdom cannot assert on: capture the option
// object instead.
const capturedOptions: EChartsOption[] = [];

const routerSearch = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

// Chart-or-table lives in the URL, so the router mock holds it the way the URL
// does: the card no longer owns this as component state.
vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  const { useHydrated } = await vi.importActual<
    typeof import("@tanstack/react-router")
  >("@tanstack/react-router");
  return {
    useHydrated,
    Link: ({
      to,
      params,
      children,
      ...props
    }: {
      to: string;
      params: Record<string, string>;
      children: React.ReactNode;
    }) => (
      <a
        href={Object.entries(params).reduce(
          (href, [key, value]) => href.replace(`$${key}`, value),
          to,
        )}
        {...props}
      >
        {children}
      </a>
    ),
    // The selected view lives in the URL now, so the router mock has to hold
    // it the way the URL does — and notify readers, so a selection re-renders
    // the page exactly as a real navigation would.
    useSearch: () =>
      useSyncExternalStore(
        (onChange: () => void) => {
          routerSearch.listeners.add(onChange);
          return () => routerSearch.listeners.delete(onChange);
        },
        () => routerSearch.current,
      ),
    useNavigate: () => (options: { search?: (previous: object) => object }) => {
      routerSearch.current = {
        ...routerSearch.current,
        ...(options.search?.(routerSearch.current) ?? {}),
      };
      routerSearch.listeners.forEach((listener) => listener());
    },
  };
});

vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: EChartsOption }) => {
    capturedOptions.push(option);
    return <div data-testid="echarts-mock" />;
  },
}));

vi.mock("@/common/hooks/use-format-number", () => ({
  useFormatNumber: () => (v: number) => String(v),
}));

let language = "en";

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    // Parameters are appended so assertions can see what was interpolated.
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
    i18n: { language },
  }),
}));

function lastOption(): EChartsOption {
  const option = capturedOptions.at(-1);
  if (!option) throw new Error("chart was never rendered");
  return option;
}

function lineSeries(option: EChartsOption): LineSeriesOption[] {
  return (
    Array.isArray(option.series) ? option.series : [option.series]
  ) as LineSeriesOption[];
}

function axisLabelFormatter(option: EChartsOption): (value: string) => string {
  const xAxis = option.xAxis as {
    axisLabel: { formatter: (value: string) => string };
  };
  return xAxis.axisLabel.formatter;
}

beforeEach(() => {
  routerSearch.current = {};
  routerSearch.listeners.clear();
  capturedOptions.length = 0;
  language = "en";
});

const multiMonth: DataSeries = [
  { date: "2026-01-31", balance: { USD: 100 } },
  { date: "2026-02-28", balance: { USD: 150 } },
  { date: "2026-03-31", balance: { USD: 120 } },
];

const singleMonth: DataSeries = [{ date: "2026-01-31", balance: { USD: 100 } }];

describe("scaled net-worth axes", () => {
  it.each([
    {
      low: 2_500_070,
      high: 2_500_570,
      labels: ["2.5M", "2.5002M", "2.5004M", "2.5006M"],
    },
    {
      low: 1_200_000,
      high: 1_260_000,
      labels: ["1.2M", "1.22M", "1.24M", "1.26M"],
    },
    { low: 76_000, high: 118_000, labels: ["60K", "80K", "100K", "120K"] },
  ])(
    "keeps distinct localized labels over $low–$high",
    ({ low, high, labels }) => {
      const data = Array.from({ length: 12 }, (_, index) => ({
        date: new Date(Date.UTC(2025, index + 1, 0)).toISOString().slice(0, 10),
        balance: { USD: low + Math.round(((high - low) * index) / 11) },
      }));
      const dates = data.map((point) => point.date);
      type TickAxis = { axisLabel: { formatter: (value: number) => string } };
      type ScaledAxis = TickAxis & {
        min: number;
        max: number;
        interval: number;
      };

      for (const locale of ["en", "fa"]) {
        language = locale;
        const hero = render(
          <MonthHeroChart
            dates={dates}
            selectedDate={dates[11]}
            onSelectDate={vi.fn()}
            dataThrough={dates[11]}
            netWorth={data}
            income={[]}
            expenses={[]}
            primaryCurrency="USD"
          />,
        );
        const [axis] = lastOption().yAxis as ScaledAxis[];
        const ticks = Array.from(
          { length: Math.round((axis.max - axis.min) / axis.interval) + 1 },
          (_, index) => axis.min + index * axis.interval,
        );
        expect(ticks).toHaveLength(labels.length);
        const heroLabels = ticks.map(axis.axisLabel.formatter);
        hero.unmount();

        const card = render(
          <NetWorthCard
            ledgerOwner="owner"
            ledgerName="book"
            valuation={null}
            data={data}
            primaryCurrency="USD"
          />,
        );
        const trendAxis = lastOption().yAxis as TickAxis;
        expect(ticks.map(trendAxis.axisLabel.formatter)).toEqual(heroLabels);
        expect(new Set(heroLabels).size).toBe(ticks.length);
        if (locale === "en") expect(heroLabels).toEqual(labels);
        if (locale === "fa") {
          expect(heroLabels.every((label) => /[۰-۹]/.test(label))).toBe(true);
        }
        card.unmount();
      }
    },
  );
});

/**
 * The pressed view's secondary fill disappears in forced colors, so Chart and
 * Table painted alike (w4/m43). Both carry `forced-selected` behind
 * their pressed state; the paint was measured in a real browser.
 */
describe("NetWorthCard view controls under forced colors", () => {
  it("gates the highlight on the pressed view", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );
    const chart = screen.getByRole("button", {
      name: "page.overview.chartView",
    });
    const table = screen.getByRole("button", {
      name: "page.overview.tableView",
    });

    expect(chart).toHaveClass("aria-pressed:forced-selected");
    expect(table).toHaveClass("aria-pressed:forced-selected");
    expect(chart).toHaveAttribute("aria-pressed", "true");
    expect(table).toHaveAttribute("aria-pressed", "false");
  });
});

describe("NetWorthCard chart series", () => {
  it("shows a visible marker for a single-point series", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={singleMonth}
        primaryCurrency="USD"
      />,
    );

    const series = lineSeries(lastOption());
    expect(series).toHaveLength(1);
    expect(series[0].data).toEqual([100]);
    expect(series[0].symbol).toBe("circle");
    expect(series[0].symbolSize).toBe(7);
    expect(series[0].showSymbol).toBe(true);
  });

  it("keeps symbols off for a multi-point series", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );

    const series = lineSeries(lastOption());
    expect(series[0].data).toEqual([100, 150, 120]);
    expect(series[0].symbol).toBe("none");
    expect(series[0].symbolSize).toBeUndefined();
    expect(series[0].showSymbol).toBe(false);
  });

  it("treats a series with one finite value among null gaps as single-point", () => {
    const data: DataSeries = [
      { date: "2026-01-31", balance: { USD: 100 } },
      { date: "2026-02-28", balance: { USD: 150, EUR: 10 } },
      { date: "2026-03-31", balance: { USD: 120 } },
    ];

    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={data}
        primaryCurrency="EUR"
      />,
    );

    const series = lineSeries(lastOption());
    const eur = series.find((item) => item.name === "EUR");
    expect(eur?.data).toEqual([null, 10, null]);
    expect(eur?.symbol).toBe("circle");
  });

  it("renders the empty state without a chart", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={[]}
        primaryCurrency="USD"
      />,
    );

    expect(screen.queryByTestId("echarts-mock")).not.toBeInTheDocument();
    expect(screen.getByText("common.noDataFound")).toBeInTheDocument();
  });

  it("keeps the currency tooltip formatter", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );

    const tooltip = lastOption().tooltip as { trigger: string };
    expect(tooltip.trigger).toBe("axis");
    // Each series formats its own point's decimal (w4/1015).
    const [usd] = lineSeries(lastOption()) as Array<{
      tooltip: { valueFormatter: (value: number, index: number) => string };
    }>;
    expect(usd!.tooltip.valueFormatter(150, 1)).toBe("150");
  });
});

describe("NetWorthCard localization", () => {
  it("formats the x-axis in the active language", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );
    expect(axisLabelFormatter(lastOption())("2026-02-28")).toBe("Feb");
  });

  it("re-renders the axis formatter when the language changes", () => {
    const { rerender } = render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );
    const englishOption = lastOption();

    language = "fr";
    rerender(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );
    const frenchOption = lastOption();

    expect(frenchOption).not.toBe(englishOption);
    expect(axisLabelFormatter(frenchOption)("2026-02-28")).toBe("févr.");
  });

  it("formats table-view month labels in the active language", async () => {
    language = "fr";
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "page.overview.tableView" }),
    );

    expect(screen.getByText("févr. 2026")).toBeInTheDocument();
    expect(screen.getByText("mars 2026")).toBeInTheDocument();
  });

  it("falls back to the raw date in the table for an unparseable date", async () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={[{ date: "not-a-date", balance: { USD: 1 } }]}
        primaryCurrency="USD"
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "page.overview.tableView" }),
    );

    expect(screen.getByText("not-a-date")).toBeInTheDocument();
  });
});

describe("NetWorthCard view toggle semantics", () => {
  function toggles() {
    return {
      chart: screen.getByRole("button", { name: "page.overview.chartView" }),
      table: screen.getByRole("button", { name: "page.overview.tableView" }),
    };
  }

  it("exposes the chart as the pressed view before any interaction", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );

    const { chart, table } = toggles();
    expect(chart).toHaveAttribute("aria-pressed", "true");
    expect(table).toHaveAttribute("aria-pressed", "false");
  });

  it("moves the pressed state onto the table and back on click", async () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );

    await userEvent.click(toggles().table);
    expect(toggles().table).toHaveAttribute("aria-pressed", "true");
    expect(toggles().chart).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(toggles().chart);
    expect(toggles().chart).toHaveAttribute("aria-pressed", "true");
    expect(toggles().table).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps keyboard activation, focus and the rendered amounts intact", async () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );

    toggles().table.focus();
    await userEvent.keyboard("{Enter}");

    expect(toggles().table).toHaveFocus();
    expect(toggles().table).toHaveAttribute("aria-pressed", "true");
    // The table view really rendered: the last month's balance is on screen.
    expect(screen.getByText("Mar 2026")).toBeInTheDocument();
    expect(screen.getAllByText(/120/).length).toBeGreaterThan(0);
  });
});

describe("NetWorthCard table view semantics (w0/030)", () => {
  it("renders a named table with month and net-worth columns, newest first, in a focusable region", async () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "page.overview.tableView" }),
    );

    const table = screen.getByRole("table", {
      name: "page.overview.netWorthByMonth",
    });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["page.overview.netWorthMonth", "common.netWorth"]);
    expect(
      within(table)
        .getAllByRole("rowheader")
        .map((header) => header.textContent),
    ).toEqual(["Mar 2026", "Feb 2026", "Jan 2026"]);
    const [, newest] = within(table).getAllByRole("row");
    expect(within(newest).getByRole("cell")).toHaveTextContent("120");

    const region = screen.getByRole("region", {
      name: "page.overview.netWorthByMonth",
    });
    expect(region).toContainElement(table);
    expect(region).toHaveAttribute("tabindex", "0");
    // Tab from the pressed toggle reaches the region without a pointer.
    for (let step = 0; step < 10 && document.activeElement !== region; step++) {
      await userEvent.tab();
    }
    expect(region).toHaveFocus();
  });
});

describe("NetWorthCard valuation status (w4/m27)", () => {
  const holding = (
    currency: string,
    overrides: Partial<NetWorthValuation["holdings"][number]> = {},
  ): NetWorthValuation["holdings"][number] => ({
    currency,
    costCurrency: "USD",
    units: 1,
    basis: "market",
    priceDate: "2026-09-26",
    stale: false,
    managed: false,
    ...overrides,
  });

  function renderWith(valuation: NetWorthValuation | null) {
    return render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={valuation}
        data={multiMonth}
        primaryCurrency="USD"
      />,
    );
  }

  function statusButton() {
    return screen.getByRole("button", {
      name: /page\.overview\.valuedAtMarket/,
    });
  }

  it("says only that the figure is at market when every price is current", () => {
    renderWith({
      holdings: [holding("BTC", { managed: true }), holding("STETH")],
      staleSince: null,
      costBasis: 100,
      unrealized: 0,
    });

    expect(statusButton()).toHaveTextContent(
      /^page\.overview\.valuedAtMarket$/,
    );
    expect(screen.queryByText(/costBasis/)).not.toBeInTheDocument();
  });

  it("counts stale prices by their oldest date, plus holdings at cost and left out", () => {
    renderWith({
      holdings: [
        holding("GLD", { stale: true, priceDate: "2017-09-08" }),
        holding("RGAGX", { stale: true, priceDate: "2017-09-08" }),
        holding("STARTUP", { basis: "cost", priceDate: null }),
        holding("VACHR", {
          basis: "notInTotal",
          costCurrency: null,
          priceDate: null,
          units: -13,
        }),
      ],
      staleSince: "2017-09-08",
      costBasis: 106826.05,
      unrealized: 10823.44,
    });

    const text = statusButton().textContent ?? "";
    expect(text).toContain(
      'page.overview.pricesNotUpdated {"date":"Sep 8, 2017","count":2}',
    );
    expect(text).toContain('page.overview.atCostCount {"count":1}');
    expect(text).toContain('page.overview.notInTotalCount {"count":1}');
    expect(screen.getByText(/page\.overview\.costBasis/).textContent).toContain(
      "+10823.44 USD",
    );
  });

  it("opens the per-holding detail with dates, tags and the Commodities link", async () => {
    renderWith({
      holdings: [
        holding("BTC", { managed: true, units: 0.332 }),
        holding("GLD", { stale: true, priceDate: "2017-09-08" }),
        holding("VACHR", {
          basis: "notInTotal",
          costCurrency: null,
          priceDate: null,
          units: -13,
        }),
      ],
      staleSince: "2017-09-08",
      costBasis: 1,
      unrealized: 1,
    });

    await userEvent.click(statusButton());

    expect(
      await screen.findByText("page.overview.valuationDetails"),
    ).toBeInTheDocument();
    expect(screen.getByText("0.332 BTC")).toBeInTheDocument();
    expect(
      screen.getByText('page.overview.holdingPrice {"date":"Sep 26, 2026"}'),
    ).toBeInTheDocument();
    expect(screen.getByText("page.overview.livePrice")).toBeInTheDocument();
    expect(
      screen.getByText('page.overview.holdingPrice {"date":"Sep 8, 2017"}'),
    ).toBeInTheDocument();
    expect(
      screen.getByText("page.overview.priceNotUpdated"),
    ).toBeInTheDocument();
    expect(screen.getByText("page.overview.noPrice")).toBeInTheDocument();
    expect(screen.getByText("page.overview.notInTotalTag")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "page.overview.updatePrices" }),
    ).toHaveAttribute("href", "/ledger/owner/book/commodities");
  });

  it("names the cost currency when a commodity was bought in two (w4/1031)", async () => {
    renderWith({
      holdings: [
        holding("BTC"),
        holding("VTI", { costCurrency: "EUR", units: 5 }),
        holding("VTI", {
          costCurrency: "USD",
          units: 4,
          basis: "cost",
          priceDate: null,
        }),
      ],
      staleSince: null,
      costBasis: 1,
      unrealized: 1,
    });

    expect(statusButton()).toHaveTextContent(
      'page.overview.atCostCount {"count":1}',
    );
    await userEvent.click(statusButton());
    const rows = within(
      await screen.findByRole("dialog", {
        name: "page.overview.valuationDetails",
      }),
    ).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual([
      "BTC",
      "VTI {EUR}",
      "VTI {USD}",
    ]);
    expect(rows[1]).toHaveTextContent("5 VTI");
    expect(rows[2]).toHaveTextContent("page.overview.noPrice");
    expect(rows[2]).toHaveTextContent("page.overview.atCostTag");
  });

  it("opens the detail from the keyboard", async () => {
    renderWith({
      holdings: [holding("BTC")],
      staleSince: null,
      costBasis: null,
      unrealized: null,
    });

    statusButton().focus();
    await userEvent.keyboard("{Enter}");
    expect(
      await screen.findByText("page.overview.valuationDetails"),
    ).toBeInTheDocument();
  });

  it("shows no status line without a valuation", () => {
    renderWith(null);
    expect(
      screen.queryByRole("button", { name: /valuedAtMarket/ }),
    ).not.toBeInTheDocument();
  });
});

/** A month's change subtracts amounts in one currency only (w4/993). */
describe("NetWorthCard monthly change", () => {
  const renderCard = (data: DataSeries) =>
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={data}
        primaryCurrency="USD"
      />,
    );
  const change = () =>
    screen.queryByText("page.overview.fromPreviousMonth")?.parentElement
      ?.textContent ?? null;

  it.each([
    {
      balance: "10000.00",
      text: "0.00 USD · 0%",
      share: "· 0%",
      color: "text-muted-foreground",
      icon: null,
    },
    {
      balance: "12013.11",
      text: "+2013.11 USD · +20.1%",
      share: "· +20.1%",
      color: "text-emerald-700",
      icon: ".lucide-trending-up",
    },
    {
      balance: "9988.00",
      text: "-12.00 USD · -0.1%",
      share: "· -0.1%",
      color: "text-rose-700",
      icon: ".lucide-trending-down",
    },
  ])(
    "uses the exact change to style $text",
    ({ balance, text, share, color, icon }) => {
      renderCard([
        { date: "2016-01-31", balance: { USD: "10000.00" } },
        { date: "2016-02-29", balance: { USD: balance } },
      ]);

      const badge = screen.getByText(share).parentElement!;
      expect(badge).toHaveTextContent(text);
      expect(badge).toHaveClass(color);
      if (icon) expect(badge.querySelector(icon)).toBeInTheDocument();
      else expect(badge.querySelector("svg")).toBeNull();
    },
  );

  // w23-routine/390: Persian's zero `۰` is a dot at mid height, so a middle
  // dot before "۰٪" read as "۰۰٪".
  it("sets the Persian share off with the Persian comma", () => {
    language = "fa";
    renderCard([
      { date: "2016-01-31", balance: { USD: "10000.00" } },
      { date: "2016-02-29", balance: { USD: "10000.00" } },
    ]);
    expect(screen.getByText("، ۰٪")).toBeInTheDocument();
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it.each([
    {
      from: "1000",
      to: "1500",
      text: "+500 USD · +50%",
      color: "text-emerald-700",
    },
    {
      from: "-1000",
      to: "-500",
      text: "+500 USD · +50%",
      color: "text-emerald-700",
    },
    { from: "-1000", to: "500", text: "+1500 USD", color: "text-emerald-700" },
    { from: "1000", to: "-500", text: "-1500 USD", color: "text-rose-700" },
    { from: "0", to: "500", text: "+500 USD", color: "text-emerald-700" },
    {
      from: "1000",
      to: "0",
      text: "-1000 USD · -100%",
      color: "text-rose-700",
    },
    {
      from: "-1000",
      to: "0",
      text: "+1000 USD · +100%",
      color: "text-emerald-700",
    },
  ])("compares $from with $to as $text", ({ from, to, text, color }) => {
    renderCard([
      { date: "2016-01-31", balance: { USD: from } },
      { date: "2016-02-29", balance: { USD: to } },
    ]);
    const badge = screen.getByText(
      "page.overview.fromPreviousMonth",
    ).previousElementSibling;
    expect(badge?.textContent).toBe(text);
    expect(badge).toHaveClass(color);
  });

  it.each([
    { balance: "1000", shareText: "· 0%" },
    { balance: "1200", shareText: "· +20%" },
    { balance: "800", shareText: "· -20%" },
  ])(
    "keeps the change amount and $shareText readable on the badge",
    async ({ balance, shareText }) => {
      renderCard([
        { date: "2016-01-31", balance: { USD: "1000" } },
        { date: "2016-02-29", balance: { USD: balance } },
      ]);

      const share = screen.getByText(shareText);
      const amount = share.parentElement!;
      const card = amount.closest<HTMLElement>('[data-slot="card"]')!;
      for (const theme of [":root", ".dark"] as const) {
        const utility = (classes: DOMTokenList, prefix: string) =>
          (theme === ".dark"
            ? [...classes].find((name) => name.startsWith(`dark:${prefix}`))
            : undefined) ??
          [...classes].find((name) => name.startsWith(prefix));
        const tintClass = utility(amount.classList, "bg-");
        expect(tintClass).toBeDefined();

        for (const text of [amount, share]) {
          const textClass =
            utility(text.classList, "text-") ??
            utility(amount.classList, "text-");
          expect(textClass).toBeDefined();
          const opacityClass = utility(text.classList, "opacity-");
          expect(
            await textContrast(textClass!, [...card.classList], theme, {
              tintClass,
              opacityClass,
            }),
            `${theme} ${text.textContent}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  it("shows no change when last month held only another currency", async () => {
    renderCard([
      { date: "2016-01-31", balance: { USD: "1000" } },
      { date: "2016-02-29", balance: { JPY: "100000" } },
    ]);
    expect(change()).toBeNull();
    expect(screen.queryByText(/99000/)).toBeNull();
    // The balances themselves still show, each in its own currency.
    expect(screen.getByText("100000 JPY")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "page.overview.tableView" }),
    );
    const [, february, january] = within(
      screen.getByRole("table", { name: "page.overview.netWorthByMonth" }),
    ).getAllByRole("row");
    expect(february).toHaveTextContent("100000");
    expect(february).toHaveTextContent("JPY");
    expect(january).toHaveTextContent("1000");
    expect(january).toHaveTextContent("USD");
  });

  it.each<[string, DataSeries, string]>([
    [
      "the same non-primary currency",
      [
        { date: "2016-01-31", balance: { JPY: "90000" } },
        { date: "2016-02-29", balance: { JPY: "100000" } },
      ],
      "+10000 JPY",
    ],
    [
      "the primary currency",
      [
        { date: "2016-01-31", balance: { USD: "1000" } },
        { date: "2016-02-29", balance: { USD: "1200" } },
      ],
      "+200 USD",
    ],
    [
      "the latest currency within a mixed previous month",
      [
        { date: "2016-01-31", balance: { USD: "1000", JPY: "90000" } },
        { date: "2016-02-29", balance: { JPY: "100000" } },
      ],
      "+10000 JPY",
    ],
  ])("compares %s", (_name, data, expected) => {
    renderCard(data);
    expect(change()).toContain(expected);
  });

  it("shows no change without a previous month", () => {
    renderCard([{ date: "2016-02-29", balance: { JPY: "100000" } }]);
    expect(change()).toBeNull();
  });

  it.each<{
    previous: Record<string, unknown>;
    current: Record<string, unknown>;
    headline: string;
    difference: string;
  }>([
    {
      previous: { USD: "-750.00" },
      current: {},
      headline: "0 USD",
      difference: "+750.00 USD · +100%",
    },
    {
      previous: {},
      current: { USD: "950.00" },
      headline: "950.00 USD",
      difference: "+950.00 USD",
    },
    {
      previous: { JPY: "1000" },
      current: {},
      headline: "0 JPY",
      difference: "-1000 JPY · -100%",
    },
  ])(
    "shows $headline and $difference when a recorded balance is empty",
    ({ previous, current, headline, difference }) => {
      renderCard([
        { date: "2016-01-31", balance: previous },
        { date: "2016-02-29", balance: current },
      ]);
      expect(screen.getByText(headline)).toBeInTheDocument();
      expect(change()?.replace("page.overview.fromPreviousMonth", "")).toBe(
        difference,
      );
    },
  );

  it("shows a dash when there is no balance point", () => {
    renderCard([]);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(change()).toBeNull();
  });
});

/**
 * A recorded balance and its monthly change keep their decimal: as doubles,
 * 9007199254740992 and 9007199254740993 are one number (w4/m52). The formatter
 * here prints what it is given, so the text shows exactly what reached it.
 */
describe("NetWorthCard exact amounts", () => {
  const renderCard = (data: DataSeries) =>
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={data}
        primaryCurrency="USD"
      />,
    );
  const change = () =>
    screen.getByText("page.overview.fromPreviousMonth").parentElement!
      .textContent;

  it.each([
    ["an increase", "9007199254740992", "9007199254740993", "+1 USD"],
    ["a decrease", "9007199254740993", "9007199254740992", "-1 USD"],
    ["the safe control", "9007199254740990", "9007199254740991", "+1 USD"],
  ])("shows %s and both months exactly", async (_name, jan, feb, expected) => {
    renderCard([
      { date: "2016-01-31", balance: { USD: jan } },
      { date: "2016-02-29", balance: { USD: feb } },
    ]);
    expect(screen.getByText(`${feb} USD`)).toBeInTheDocument();
    expect(change()).toContain(expected);

    await userEvent.click(
      screen.getByRole("button", { name: "page.overview.tableView" }),
    );
    const [, february, january] = within(
      screen.getByRole("table", { name: "page.overview.netWorthByMonth" }),
    ).getAllByRole("row");
    expect(february).toHaveTextContent(`${feb} USD`);
    expect(january).toHaveTextContent(`${jan} USD`);
  });
});

// w21/995: a future-dated entry put next month at the end of the series, and the
// headline read it with a falling arrow.
describe("NetWorthCard headline", () => {
  const withFuture: DataSeries = [
    { date: "2026-09-30", balance: { USD: 1000 } },
    { date: "2026-10-31", balance: { USD: 1200 } },
    { date: "2026-11-30", balance: { USD: 700 } },
  ];

  it("stops at the current month", () => {
    render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={null}
        data={withFuture}
        primaryCurrency="USD"
        today="2026-10-24"
      />,
    );

    expect(screen.getAllByText(/1200/).length).toBeGreaterThan(0);
    expect(screen.getByText(/\+200/)).toBeInTheDocument();
    expect(screen.queryByText(/-500/)).toBeNull();
  });
});

describe("NetWorthCard follows the page's month", () => {
  const valuation: NetWorthValuation = {
    basis: "market",
    holdings: [],
    staleSince: null,
  } as unknown as NetWorthValuation;

  function renderAt(selectedDate?: string) {
    return render(
      <NetWorthCard
        ledgerOwner="owner"
        ledgerName="book"
        valuation={valuation}
        data={multiMonth}
        primaryCurrency="USD"
        today="2026-03-31"
        selectedDate={selectedDate}
      />,
    );
  }

  it("leads with a past month's close, its change, and the day it is for", () => {
    renderAt("2026-02-28");
    // February: 150, up 50 from January.
    expect(document.body.textContent).toContain("150");
    expect(document.body.textContent).toContain("+50 USD");
    expect(screen.getByText("Feb 28, 2026")).toBeInTheDocument();
    // The valuation note speaks for today's holdings, not February's.
    expect(screen.queryByText(/valuedAtMarket/)).not.toBeInTheDocument();
    // The month is marked on the line.
    const [series] = lineSeries(lastOption());
    expect(series.markPoint).toMatchObject({
      data: [{ name: "selected", coord: [1, 150] }],
    });
  });

  it("keeps the latest figure for the latest month, dated", () => {
    renderAt("2026-03-31");
    expect(document.body.textContent).toContain("-30 USD");
    expect(screen.getByText("Mar 31, 2026")).toBeInTheDocument();
  });
});
