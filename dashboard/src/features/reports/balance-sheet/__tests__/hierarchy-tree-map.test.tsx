import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { EChartsOption } from "echarts";
import { HierarchyTreeMap } from "../hierarchy-tree-map";
import type { SerializableTreeNode } from "@/graphql/definitions";
import { sumDecimalNumbers } from "@/common/lib/beancount/decimal-number";
import { init } from "@/common/components/react-echarts/runtime";
import { use as registerCharts } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { node } from "../../overview/components/__tests__/overview-chart-test-utils";
import { tooltipHtml } from "@/test/tooltip-html";

const ledger = vi.hoisted(() => ({ renderCommas: true }));
const chart = vi.hoisted(() => ({ option: undefined as unknown }));

// The real number formatter, inside a ledger whose render_commas a test sets.
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerData: { options: { renderCommas: ledger.renderCommas } },
  }),
}));

// The chart itself is not drawn in jsdom; keep the option it was given.
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: unknown }) => {
    chart.option = option;
    return <div data-testid="react-echarts">Mocked Chart</div>;
  },
}));

registerCharts(SVGRenderer);

beforeEach(() => {
  ledger.renderCommas = true;
  chart.option = undefined;
});

interface Tile {
  name: string;
  value: number;
  amount: string;
  children?: Tile[];
  itemStyle: { color: string };
}

type Formatter = (params: unknown) => string;

/**
 * An account with its own balance; its total with sub-accounts is summed per
 * unit, exactly, the way the API reports `balanceChildren`.
 */
function account(
  name: string,
  own: Record<string, string> = {},
  children: SerializableTreeNode[] = [],
): SerializableTreeNode {
  const units = new Set([
    ...Object.keys(own),
    ...children.flatMap((child) => Object.keys(child.balanceChildren)),
  ]);
  const total = Object.fromEntries(
    [...units].map((unit) => [
      unit,
      sumDecimalNumbers([
        ...(own[unit] === undefined ? [] : [own[unit]]),
        ...children.flatMap((child) => child.balanceChildren[unit] ?? []),
      ]),
    ]),
  );
  return { ...node(name, own, children), balanceChildren: total };
}

function draw(
  data: SerializableTreeNode,
  props: { inverse?: boolean; currency?: string } = {},
) {
  render(<HierarchyTreeMap data={data} title="Test" {...props} />);
  const option = chart.option as EChartsOption & {
    series: Array<{ data: Tile[] } & Record<string, unknown>>;
    tooltip: { formatter: Formatter; trigger: string };
    title: { text: string };
  };
  const root = option.series[0]?.data[0];
  const leaves = (tile: Tile | undefined = root): Tile[] =>
    !tile ? [] : tile.children ? tile.children.flatMap(leaves) : [tile];
  const html = (tile: Tile) =>
    option.tooltip.formatter({
      name: tile.name,
      value: tile.value,
      data: tile,
    });
  const tooltip = (tile: Tile) =>
    html(tile)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  return { option, root, leaves, html, tooltip };
}

/** What each drawn tile's tooltip says, as `amount unit (share) account`. */
const tooltips = (drawn: ReturnType<typeof draw>) =>
  drawn.leaves().map(drawn.tooltip).sort();

// American Airlines' Equity, as the ledger signs it; shown inverted, it nets
// to -4,912, the opposite of the usual sign.
const americanAirlinesEquity = () =>
  account("Equity", {}, [
    account("Equity:Adjustments", { MUSD: "688" }),
    account("Equity:CommonStockAndAPIC", { MUSD: "-7431" }),
    account("Equity:OtherComprehensiveIncome", { MUSD: "4343" }),
    account("Equity:RetainedEarnings", { MUSD: "7312" }),
  ]);

describe("HierarchyTreeMap", () => {
  describe("Empty state", () => {
    it("should return an empty series when data is null", () => {
      render(
        <HierarchyTreeMap
          data={null as unknown as SerializableTreeNode}
          title="Test"
        />,
      );
      expect((chart.option as EChartsOption).series).toEqual([]);
    });

    it("shows No Data Available only for a section with no balance in any unit", () => {
      const { option } = draw(
        account("Liabilities", {}, [
          account("Liabilities:Card", { USD: "0.00", EUR: "0" }),
        ]),
      );
      expect(option.series).toEqual([]);
      expect(screen.queryByText(/Amounts are shown/)).not.toBeInTheDocument();
    });
  });

  describe("sign (w5/1283)", () => {
    it("draws a section that nets to the opposite sign, with signed amounts", () => {
      const drawn = draw(americanAirlinesEquity(), {
        inverse: true,
        currency: "MUSD",
      });

      expect(drawn.root.value).toBe(12343);
      expect(tooltips(drawn)).toEqual([
        "-4,343 MUSD (35.2%) Equity:OtherComprehensiveIncome",
        "-688 MUSD (5.6%) Equity:Adjustments",
        "-7,312 MUSD (59.2%) Equity:RetainedEarnings",
      ]);
    });

    it("draws a section whose every account has the other sign", () => {
      const drawn = draw(
        account("Assets", {}, [
          account("Assets:US:BofA:Checking", { USD: "-10240.11" }),
        ]),
      );
      // A size below 0 draws as 0, which left the chart blank.
      expect(drawn.root.value).toBe(10240.11);
      expect(drawn.leaves().map((tile) => tile.value)).toEqual([10240.11]);
      expect(tooltips(drawn)).toEqual([
        "-10,240.11 USD (100.0%) Assets:US:BofA:Checking",
      ]);
    });

    it("divides shares by what it draws, so they add up to 100%", () => {
      // AppFolio's Equity nets to its usual sign; one account has the other.
      const drawn = draw(
        account("Equity", {}, [
          account("Equity:CommonStockAndAPIC", { MUSD: "-324.118" }),
          account("Equity:RetainedEarnings", { MUSD: "-560.917" }),
          account("Equity:Adjustments", { MUSD: "629.101" }),
        ]),
        { inverse: true, currency: "MUSD" },
      );
      expect(tooltips(drawn)).toEqual([
        "324.118 MUSD (36.6%) Equity:CommonStockAndAPIC",
        "560.917 MUSD (63.4%) Equity:RetainedEarnings",
      ]);
    });

    it("draws a section whose accounts cancel out with the positive side", () => {
      const drawn = draw(
        account("Assets", {}, [
          account("Assets:Cash", { USD: "100" }),
          account("Assets:Loan", { USD: "-100" }),
        ]),
      );
      expect(tooltips(drawn)).toEqual(["100.00 USD (100.0%) Assets:Cash"]);
    });

    // Nor a sliver "0.0%", nor the rest "100.0%" (w23-routine/372); the
    // tooltip is HTML, so its "<" is escaped.
    it("writes a sliver's share as <0.1% and the rest's short of 100%", () => {
      const drawn = draw(
        account("Assets", {}, [
          account("Assets:Bank", { USD: "9996" }),
          account("Assets:Coins", { USD: "4" }),
        ]),
      );
      expect(tooltips(drawn)).toEqual([
        "4.00 USD (&lt;0.1%) Assets:Coins",
        "9,996.00 USD (99.9%) Assets:Bank",
      ]);
    });

    it.each([
      [false, ["300", "100"]],
      [true, ["-300", "-100"]],
    ])(
      "keeps an ordinary section's shares (inverse %s)",
      (inverse, [bank, cash]) => {
        const drawn = draw(
          account("Liabilities", {}, [
            account("Liabilities:Bank", { USD: bank }),
            account("Liabilities:Cash", { USD: cash }),
          ]),
          { inverse },
        );
        expect(drawn.leaves().map((tile) => tile.value)).toEqual([300, 100]);
        expect(tooltips(drawn)).toEqual([
          "100.00 USD (25.0%) Liabilities:Cash",
          "300.00 USD (75.0%) Liabilities:Bank",
        ]);
      },
    );
  });

  describe("own balances (w5/1284)", () => {
    const food = () =>
      account("Expenses", {}, [
        account("Expenses:Food", { USD: "900.00" }, [
          account("Expenses:Food:Restaurants", { USD: "100.00" }),
        ]),
        account("Expenses:Rent", { USD: "1000.00" }),
      ]);

    it("gives money posted to a parent its own tile beside its children", () => {
      const drawn = draw(food());

      expect(tooltips(drawn)).toEqual([
        "1,000.00 USD (50.0%) Expenses:Rent",
        "100.00 USD (5.0%) Expenses:Food:Restaurants",
        "900.00 USD (45.0%) Expenses:Food",
      ]);
      // Food's area holds both tiles, and its own tooltip keeps its total.
      const group = drawn.root.children!.find(
        (tile) => tile.name === "Expenses:Food",
      )!;
      expect(group.children!.map((tile) => [tile.name, tile.value])).toEqual([
        ["Expenses:Food:Restaurants", 100],
        ["Expenses:Food", 900],
      ]);
      expect(drawn.tooltip(group)).toBe("1,000.00 USD (50.0%) Expenses:Food");
      // The own tile keeps the color of the account's children.
      expect(group.children![1].itemStyle.color).toBe(
        group.children![0].itemStyle.color,
      );
    });

    it("adds no tile for a parent with nothing of its own in the chart's unit", () => {
      const drawn = draw(
        account("Expenses", {}, [
          account("Expenses:Federal", { USD: "27635.92" }, [
            account("Expenses:Federal:PreTax401k", { IRAUSD: "18000" }),
          ]),
          account("Expenses:Bank", {}, [
            account("Expenses:Bank:Fees", { USD: "100" }),
          ]),
        ]),
      );
      expect(
        drawn.leaves().map((tile) => [tile.name, tile.value, tile.amount]),
      ).toEqual([
        ["Expenses:Federal", 27635.92, "27635.92"],
        ["Expenses:Bank:Fees", 100, "100"],
      ]);
    });

    it("gives the section root's own balance a tile", () => {
      const drawn = draw(
        account("Assets", { USD: "50" }, [
          account("Assets:Bank", { USD: "150" }),
        ]),
      );
      expect(drawn.root.value).toBe(200);
      expect(drawn.leaves().map((tile) => [tile.name, tile.value])).toEqual([
        ["Assets:Bank", 150],
        ["Assets", 50],
      ]);
    });

    it("counts each balance once in a deep tree", () => {
      const drawn = draw(
        account("Assets", {}, [
          account("Assets:A", { USD: "1" }, [
            account("Assets:A:B", { USD: "2" }, [
              account("Assets:A:B:C", { USD: "4" }),
            ]),
          ]),
        ]),
      );
      expect(drawn.root.value).toBe(7);
      expect(drawn.leaves().map((tile) => tile.value)).toEqual([4, 2, 1]);
    });
  });

  describe("tooltip amounts (w5/1285)", () => {
    const one = (unit: string, amount: string) =>
      tooltips(
        draw(
          account("Assets", {}, [account("Assets:Wallet", { [unit]: amount })]),
          {
            currency: unit,
          },
        ),
      )[0];

    it.each([
      ["USD", "28800.00", "28,800.00 USD"],
      ["USD", "1099.8", "1,099.80 USD"],
      ["BTC", "0.00412345", "0.00412345 BTC"],
      ["BTC", "0.1256789", "0.1256789 BTC"],
      ["JPY", "1500", "1,500 JPY"],
      ["USD", "9007199254740993", "9,007,199,254,740,993.00 USD"],
    ])("writes %s %s as the statement does", (unit, amount, text) => {
      expect(one(unit, amount)).toBe(`${text} (100.0%) Assets:Wallet`);
    });

    it("keeps a sub-cent share of the drawn total", () => {
      const drawn = draw(
        account("Assets", {}, [
          account("Assets:WalletA", { BTC: "0.00412345" }),
          account("Assets:WalletB", { BTC: "0.12567890" }),
        ]),
        { currency: "BTC" },
      );
      expect(tooltips(drawn)).toEqual([
        "0.00412345 BTC (3.2%) Assets:WalletA",
        "0.12567890 BTC (96.8%) Assets:WalletB",
      ]);
    });

    it("leaves out grouping when render_commas is off", () => {
      ledger.renderCommas = false;
      expect(one("USD", "28800.00")).toBe(
        "28800.00 USD (100.0%) Assets:Wallet",
      );
    });

    it("reads 0 in the unit, never NaN, for a point with no amount", () => {
      const { option } = draw(
        account("Assets", {}, [account("Assets:Bank", { USD: "10" })]),
      );
      expect(option.tooltip.formatter({ name: "", value: 0 })).toContain(
        "0.00 USD (0.0%)",
      );
    });
  });

  describe("unit (w5/1286)", () => {
    it("draws a section with none of the page's currency in a unit it holds, and names it", () => {
      const drawn = draw(
        account("Income", {}, [
          account("Income:US:Federal", {}, [
            account("Income:US:Federal:PreTax401k", { IRAUSD: "-18000" }),
          ]),
        ]),
        { inverse: true, currency: "USD" },
      );
      expect(tooltips(drawn)).toEqual([
        "18,000 IRAUSD (100.0%) Income:US:Federal:PreTax401k",
      ]);
      expect(
        screen.getByText("Amounts are shown in IRAUSD."),
      ).toBeInTheDocument();
    });

    it("draws the page's currency and names the units it leaves out", () => {
      const drawn = draw(
        account("Income", {}, [
          account("Income:Salary", { USD: "-1000.00" }),
          account("Income:PreTax401k", { IRAUSD: "-18000" }),
          account("Income:Vacation", { VACHR: "-130" }),
        ]),
        { inverse: true, currency: "USD" },
      );
      expect(tooltips(drawn)).toEqual(["1,000.00 USD (100.0%) Income:Salary"]);
      expect(
        screen.getByText(
          "Amounts are shown in USD. Balances in IRAUSD, VACHR are not included.",
        ),
      ).toBeInTheDocument();
    });

    it.each([[{ EUR: "10", GBP: "10" }], [{ GBP: "10", EUR: "10" }]])(
      "picks the same unit whatever the key order (%o)",
      (savings) => {
        draw(
          account("Assets", {}, [
            account("Assets:Savings", savings),
            account("Assets:Cash", { EUR: "5" }),
          ]),
          { currency: "USD" },
        );
        expect(
          screen.getByText(
            "Amounts are shown in EUR. Balances in GBP are not included.",
          ),
        ).toBeInTheDocument();
      },
    );

    it("says nothing when the page's currency is the only unit", () => {
      draw(account("Assets", {}, [account("Assets:Bank", { USD: "10" })]));
      expect(screen.queryByText(/Amounts are shown/)).not.toBeInTheDocument();
    });
  });

  describe("real layout", () => {
    /** Tiles ECharts draws at 600×250: filled paths in the treemap palette. */
    function drawnTiles(option: EChartsOption, colors: string[]): number {
      const instance = init(undefined, undefined, {
        renderer: "svg",
        ssr: true,
        width: 600,
        height: 250,
      });
      try {
        instance.setOption({ ...option, animation: false });
        const svg = instance.renderToSVGString().toLowerCase();
        return colors.reduce(
          (count, color) =>
            count + svg.split(`fill="${color.toLowerCase()}"`).length - 1,
          0,
        );
      } finally {
        instance.dispose();
      }
    }

    it("fills the chart for a section that nets to the opposite sign", () => {
      const drawn = draw(americanAirlinesEquity(), {
        inverse: true,
        currency: "MUSD",
      });
      const colors = drawn.leaves().map((tile) => tile.itemStyle.color);
      expect(drawnTiles(drawn.option, colors)).toBeGreaterThanOrEqual(3);
    });
  });

  // An account name or a unit is the ledger's own text, which a public
  // ledger's reader did not write.
  describe("ledger text in the tooltip", () => {
    const shown = (drawn: ReturnType<typeof draw>) =>
      tooltipHtml(drawn.html(drawn.leaves()[0]));

    it("shows an account name that reads as markup as text", () => {
      const name = "Equity:<img src=x onerror=alert(1)>";
      const drawn = draw(
        account("Equity", {}, [account(name, { USD: "-100" })]),
        { inverse: true },
      );
      const div = shown(drawn);
      expect(div.querySelector("img")).toBeNull();
      expect(div.querySelector("em")?.textContent).toBe(name);
      expect(div.textContent).toContain("100.00 USD (100.0%)");
    });

    it("shows a unit that reads as markup as text", () => {
      const drawn = draw(
        account("Assets", {}, [account("Assets:Bank", { "<b>X": "100" })]),
      );
      const div = shown(drawn);
      expect(div.querySelector("b")).toBeNull();
      expect(div.textContent).toContain("100 <b>X (100.0%)");
    });
  });

  describe("Chart configuration", () => {
    const assets = () =>
      account("Assets", {}, [account("Assets:Bank", { USD: "1000" })]);

    it("titles the chart and draws a treemap", () => {
      const { option } = draw(assets());
      expect(option.title.text).toBe("Test");
      expect(option.series[0].type).toBe("treemap");
      expect(option.tooltip.trigger).toBe("item");
    });

    it("should enable animation", () => {
      const { option } = draw(assets());
      expect(option.animation).toBe(true);
      expect(option.animationDuration).toBe(1000);
    });

    it("should not zoom into a node on click", () => {
      // roam is false and the breadcrumb is hidden, so a zoom-to-node click
      // would strand the user off-screen with no way to pan or navigate back.
      const { option } = draw(assets());
      expect(option.series[0].nodeClick).toBe(false);
      expect(option.series[0].roam).toBe(false);
      expect(option.series[0].breadcrumb).toEqual({ show: false });
    });

    it("should apply className to container", () => {
      const { container } = render(
        <HierarchyTreeMap
          data={assets()}
          title="Test"
          className="custom-class"
        />,
      );
      expect(container.firstChild).toHaveClass("custom-class");
    });
  });
});
