import { render } from "@testing-library/react";
import type { EChartsOption } from "echarts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LineChart } from "@/features/reports/balance-sheet/line-chart";
import {
  ActivityBreakdownChart,
  NetCashFlowChart,
} from "@/features/reports/cash-flow/cash-flow-charts";
import type { CashFlowIntervalPoint } from "@/features/reports/cash-flow/lib/model";
import { PeriodDataDisclosures } from "@/features/reports/components/period-data-disclosures";
import { SingleDateBalanceChart } from "@/features/reports/income-statement/date-balance-chart/single-date-balance-chart";
import { StackDateBalanceChart } from "@/features/reports/income-statement/date-balance-chart/stack-date-balance-chart";
import { tooltipHtml } from "@/test/tooltip-html";

/**
 * A tooltip is the detailed readout, so it has to agree with the journal below
 * it. Both charts used the cash formatter, which caps at three fraction
 * digits: 4.00995 ETH read as 4.01 while the journal showed the real quantity.
 * These cases run each chart's own tooltip formatter through the real
 * `formatQuantity`, with the params shape ECharts passes it.
 */

const captured: EChartsOption[] = [];

vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: EChartsOption }) => {
    captured.push(option);
    return <div data-testid="chart" />;
  },
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

// Real formatter, real render_commas default — only the provider is stubbed.
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { renderCommas: true } } }),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));

beforeEach(() => {
  captured.length = 0;
});

type Formatter = (params: unknown) => string;

function tooltipFormatter(): Formatter {
  const option = captured.at(-1);
  if (!option) throw new Error("chart was never rendered");
  const tooltip = option.tooltip as { formatter: Formatter };
  return tooltip.formatter;
}

/** Strips the markup so a case asserts on what a reader actually sees. */
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const ETH_BALANCES = [
  { date: "2026-04", balance: { ETH: "2" } },
  { date: "2026-05", balance: { ETH: "4.00995" } },
];

describe("account balance tooltip", () => {
  function renderAndFormat(
    data: Array<{ date: string; balance: Record<string, string> }>,
    point: { date: string; series: string; value: number },
  ) {
    render(<LineChart data={data} interval="monthly" primarySeries="ETH" />);
    return text(
      tooltipFormatter()([
        {
          name: point.date,
          seriesName: point.series,
          value: [point.date, point.value],
          color: "#000",
        },
      ]),
    );
  }

  it("reports the reproduced ETH balance in full", () => {
    expect(
      renderAndFormat(ETH_BALANCES, {
        date: "2026-05",
        series: "ETH",
        value: 4.00995,
      }),
    ).toContain("4.00995");
  });

  it("does not round it to the cash formatter's three digits", () => {
    const out = renderAndFormat(ETH_BALANCES, {
      date: "2026-05",
      series: "ETH",
      value: 4.00995,
    });
    expect(out).not.toMatch(/\b4\.01\b/);
  });

  it("leaves a whole quantity without invented decimals", () => {
    expect(
      renderAndFormat(ETH_BALANCES, {
        date: "2026-04",
        series: "ETH",
        value: 2,
      }),
    ).toMatch(/ETH: 2\b/);
  });

  it("keeps an ordinary USD balance in its usual shape", () => {
    expect(
      renderAndFormat([{ date: "2026-05", balance: { USD: "6903.12" } }], {
        date: "2026-05",
        series: "USD",
        value: 6903.12,
      }),
    ).toContain("6,903.12");
  });

  it("keeps a small fractional holding", () => {
    expect(
      renderAndFormat([{ date: "2026-05", balance: { BTC: "0.004" } }], {
        date: "2026-05",
        series: "BTC",
        value: 0.004,
      }),
    ).toContain("0.004");
  });
});

describe("changes over time tooltip", () => {
  const ETH_CHANGES = [
    { date: "2025-08", balance: { ETH: "-1.5" } },
    { date: "2026-05", balance: { ETH: "2.00995" } },
  ];

  function renderAndFormat(
    data: Array<{ date: string; balance: Record<string, string> }>,
    point: { date: string; series: string; value: number },
  ) {
    render(
      <SingleDateBalanceChart
        data={data}
        interval="monthly"
        primarySeries="ETH"
      />,
    );
    return text(
      tooltipFormatter()([
        {
          name: point.date,
          seriesName: point.series,
          value: point.value,
          color: "#000",
        },
      ]),
    );
  }

  it("reports the reproduced ETH change in full, with its sign", () => {
    expect(
      renderAndFormat(ETH_CHANGES, {
        date: "2026-05",
        series: "ETH",
        value: 2.00995,
      }),
    ).toContain("+2.00995");
  });

  it("does not round it to the cash formatter's three digits", () => {
    const out = renderAndFormat(ETH_CHANGES, {
      date: "2026-05",
      series: "ETH",
      value: 2.00995,
    });
    expect(out).not.toMatch(/\+2\.01\b/);
  });

  it("keeps a negative change negative", () => {
    expect(
      renderAndFormat(ETH_CHANGES, {
        date: "2025-08",
        series: "ETH",
        value: -1.5,
      }),
    ).toContain("-1.5");
  });

  it("shows a recorded zero change without a positive sign", () => {
    expect(
      renderAndFormat([{ date: "2026-06", balance: { ETH: "0" } }], {
        date: "2026-06",
        series: "ETH",
        value: 0,
      }),
    ).toBe("2026-06 ETH: 0");
  });

  it("keeps an ordinary USD change in its usual shape", () => {
    expect(
      renderAndFormat([{ date: "2026-05", balance: { USD: "1234.50" } }], {
        date: "2026-05",
        series: "USD",
        value: 1234.5,
      }),
    ).toContain("+1,234.5");
  });
});

describe("statement tooltip period precision", () => {
  const date = "2017-12-31";
  const point: CashFlowIntervalPoint = {
    date,
    activities: { operating: {}, investing: {}, financing: {} },
    net: {},
    rounding: {},
  };
  const hovered = (unit: string, seriesIndex: number, value: number) => ({
    name: date,
    seriesName: unit,
    seriesIndex,
    dataIndex: 0,
    value,
    color: "#000",
  });

  it.each([
    ["USD", "3703.90", "+3,703.90"],
    ["BTC", "0.12345678", "+0.12345678"],
    ["USD", "0", "0"],
  ])("reads the exact net %s cash flow for %s", (unit, source, amount) => {
    render(<NetCashFlowChart data={[{ ...point, net: { [unit]: source } }]} />);
    expect(text(tooltipFormatter()([hovered(unit, 0, Number(source))]))).toBe(
      `${date.slice(0, 7)} ${unit}: ${amount}`,
    );
  });

  it("reads the displayed zero when a positive amount rounds to zero", () => {
    render(
      <PeriodDataDisclosures
        value={{ conversion: "at_cost", isOpen: () => false, setOpen: vi.fn() }}
      >
        <NetCashFlowChart data={[{ ...point, net: { USD: "0.004" } }]} />
      </PeriodDataDisclosures>,
    );
    expect(text(tooltipFormatter()([hovered("USD", 0, 0.004)]))).toContain(
      "USD: 0.00",
    );
  });

  it("reads the exact financing amount in the hovered currency", () => {
    render(
      <ActivityBreakdownChart
        data={[
          {
            ...point,
            activities: {
              operating: { USD: "123.45" },
              investing: {},
              financing: { USD: "-5631.70", BTC: "0.12345678" },
            },
          },
        ]}
      />,
    );
    expect(text(tooltipFormatter()(hovered("USD", 2, -5631.7)))).toContain(
      "page.cashFlow.financing -5,631.70 USD",
    );
    expect(text(tooltipFormatter()(hovered("BTC", 5, 0.12345678)))).toContain(
      "page.cashFlow.financing +0.12345678 BTC",
    );
  });

  it("reads the hovered stacked account with its displayed sign and digits", () => {
    const account = "Income:US:Hoogle:Match401k";
    render(
      <StackDateBalanceChart
        inverted
        data={[
          {
            date,
            balance: { USD: "9090.00" },
            accountBalances: {
              "Income:Other": { USD: "90.00" },
              [account]: { USD: "9000.00" },
            },
          },
        ]}
      />,
    );
    expect(text(tooltipFormatter()(hovered("USD", 1, -9000)))).toContain(
      `${account} -9,000.00 USD`,
    );
  });
});

// A unit or an account name is the ledger's own text, which a public ledger's
// reader did not write.
describe("chart tooltips show ledger text as text", () => {
  const MARKUP = "<img src=x onerror=alert(1)>";
  const date = "2017-12-31";
  const point: CashFlowIntervalPoint = {
    date,
    activities: { operating: {}, investing: {}, financing: {} },
    net: {},
    rounding: {},
  };
  const hovered = (seriesIndex = 0) => ({
    name: date,
    seriesName: MARKUP,
    seriesIndex,
    dataIndex: 0,
    value: 5,
    color: "#000",
  });
  const shown = (params: unknown) => tooltipHtml(tooltipFormatter()(params));

  it("balance line chart: a unit", () => {
    render(<LineChart data={[{ date, balance: { [MARKUP]: "5" } }]} />);
    const div = shown([{ ...hovered(), value: [date, 5] }]);
    expect(div.querySelector("img")).toBeNull();
    expect(div.textContent).toContain(`${MARKUP}: 5`);
  });

  it("changes chart: a unit", () => {
    render(
      <SingleDateBalanceChart data={[{ date, balance: { [MARKUP]: "5" } }]} />,
    );
    const div = shown([hovered()]);
    expect(div.querySelector("img")).toBeNull();
    expect(div.textContent).toContain(`${MARKUP}: +5`);
  });

  it("stacked chart: an account and a unit", () => {
    const account = `Income:${MARKUP}`;
    render(
      <StackDateBalanceChart
        data={[
          {
            date,
            balance: { [MARKUP]: "5" },
            accountBalances: { [account]: { [MARKUP]: "5" } },
          },
        ]}
      />,
    );
    const div = shown(hovered());
    expect(div.querySelector("img")).toBeNull();
    expect(div.textContent).toContain(account);
    expect(div.textContent).toContain(`5 ${MARKUP}`);
  });

  it("net cash flow chart: a unit", () => {
    render(<NetCashFlowChart data={[{ ...point, net: { [MARKUP]: "5" } }]} />);
    const div = shown([hovered()]);
    expect(div.querySelector("img")).toBeNull();
    expect(div.textContent).toContain(`${MARKUP}: +5`);
  });

  it("activity breakdown chart: a unit", () => {
    render(
      <ActivityBreakdownChart
        data={[
          {
            ...point,
            activities: {
              operating: { [MARKUP]: "5" },
              investing: {},
              financing: {},
            },
          },
        ]}
      />,
    );
    const div = shown(hovered());
    expect(div.querySelector("img")).toBeNull();
    expect(div.textContent).toContain(`+5 ${MARKUP}`);
  });
});
