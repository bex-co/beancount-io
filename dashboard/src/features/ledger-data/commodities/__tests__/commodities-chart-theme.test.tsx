import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ECharts } from "echarts/core";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { opacity } from "@/common/lib/chart/color";
import { ThemeProvider, useTheme } from "@/common/providers/theme-provider";
import type { Theme } from "@/common/providers/theme-provider/type";
import CommoditiesPage from "../index";

/**
 * The Commodities lines took the brand color read once from the stylesheet
 * and kept it until a full reload, so a theme change left them, and every
 * chart opened afterwards, in the old theme's green (w5/1299). The real page,
 * client wrapper and ECharts model run; jsdom cannot paint, so the chart
 * renders SVG.
 */
const charts = vi.hoisted(() => [] as ECharts[]);
vi.mock("@/common/components/react-echarts/runtime", async () => {
  const runtime = await vi.importActual<
    typeof import("@/common/components/react-echarts/runtime")
  >("@/common/components/react-echarts/runtime");
  const { use, setPlatformAPI } = await import("echarts/core");
  const { SVGRenderer } = await import("echarts/renderers");
  use(SVGRenderer);
  setPlatformAPI({ measureText: (text) => ({ width: text.length * 7 }) });
  return {
    ...runtime,
    init: (element: HTMLElement, theme?: string) => {
      const chart = runtime.init(element, theme, {
        renderer: "svg",
        ssr: true,
        width: 600,
        height: 300,
      });
      charts.push(chart);
      return chart;
    },
  };
});
vi.mock("@/common/components/react-echarts", async () => {
  const { ReactEChartsClient } =
    await import("@/common/components/react-echarts/client");
  return { ReactECharts: ReactEChartsClient };
});
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "Demo Books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: false }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

const LIGHT_BRAND = "#2b7e00";
const DARK_BRAND = "#5fc535";

function client() {
  return new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          observer.next({
            data:
              operation.operationName === "GetLedgerCommodities"
                ? {
                    getLedgerCommodities: [
                      {
                        __typename: "CommodityPairWithPrices",
                        base: "GLD",
                        quote: "USD",
                        prices: ["150.00", "221.08", "300.00"].map(
                          (value, index) => ({
                            __typename: "PricePoint",
                            date: `2016-0${index + 1}-01`,
                            value,
                          }),
                        ),
                      },
                    ],
                  }
                : { getLedgerManagedPrices: [] },
          });
          observer.complete();
        }),
    ),
  });
}

let pickTheme!: (theme: Theme) => void;
let showPage!: (shown: boolean) => void;
/** The app: the theme outlives the page, which a reader can leave and reopen. */
function App() {
  pickTheme = useTheme().setTheme;
  const [shown, setShown] = useState(true);
  showPage = setShown;
  const [apollo] = useState(client);
  return shown ? (
    <ApolloProvider client={apollo}>
      <CommoditiesPage />
    </ApolloProvider>
  ) : (
    <p>Budget</p>
  );
}

type PriceSeries = {
  itemStyle: { color: string };
  areaStyle: { color: { colorStops: Array<{ color: string }> } };
};

async function line(): Promise<{ line: string; fill: string[] }> {
  await screen.findByText("GLD/USD");
  await vi.waitFor(() => {
    if (!charts.some((each) => !each.isDisposed())) throw new Error("none");
  });
  const chart = charts.findLast((each) => !each.isDisposed())!;
  const [series] = (chart.getOption() as unknown as { series: PriceSeries[] })
    .series;
  return {
    line: series.itemStyle.color,
    fill: series.areaStyle.color.colorStops.map((stop) => stop.color),
  };
}

const drawnIn = (brand: string) => ({
  line: brand,
  fill: [opacity(brand, 0.3), opacity(brand, 0.05)],
});

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  // The stylesheet's light brand token, as a page that has never been dark
  // reads it: a color read from here once and kept stays light.
  document.documentElement.style.setProperty(
    "--primary",
    "oklch(0.52 0.17 138)",
  );
});
afterEach(() => {
  cleanup();
  charts.length = 0;
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty("--primary");
  document.documentElement.classList.remove("light", "dark");
});

describe("Commodity chart colors after a theme change (w5/1299)", () => {
  it("redraws the line and its fill in each theme", async () => {
    render(
      <ThemeProvider defaultTheme="light">
        <App />
      </ThemeProvider>,
    );
    expect(await line()).toEqual(drawnIn(LIGHT_BRAND));

    act(() => pickTheme("dark"));
    expect(await line()).toEqual(drawnIn(DARK_BRAND));

    act(() => pickTheme("light"));
    expect(await line()).toEqual(drawnIn(LIGHT_BRAND));
  });

  it("keeps the new theme after the page is left and reopened", async () => {
    render(
      <ThemeProvider defaultTheme="light">
        <App />
      </ThemeProvider>,
    );
    expect(await line()).toEqual(drawnIn(LIGHT_BRAND));
    act(() => pickTheme("dark"));

    act(() => showPage(false));
    expect(screen.getByText("Budget")).toBeInTheDocument();
    act(() => showPage(true));
    expect(await line()).toEqual(drawnIn(DARK_BRAND));
  });
});
