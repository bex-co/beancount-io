import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LedgerSearchParamsContext,
  type LedgerSearchParams,
} from "@/common/providers/ledger-search-params-provider";
import CommoditiesPage from "../index";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "Demo Books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => <div data-testid="price-chart" />,
}));

const managedSource = {
  __typename: "ManagedPriceSource",
  url: "https://beancount.io/prices/ETH-USD",
  alias: "ETH-USD",
  commodity: "ETH",
  quote: "USD",
  source: "coinbase",
  latestPriceDate: "2026-10-20",
  nextRefreshAt: "2026-10-20T09:00:00.000Z",
  freshness: "stale",
  error: null,
};

const clients: ApolloClient[] = [];
afterEach(() => clients.splice(0).forEach((client) => client.stop()));

/**
 * The Commodities page under the header's filters (w3-routine/m69): it reads
 * prices for the Time window, re-reads that window after a managed refresh,
 * and an empty window does not claim the ledger records no prices.
 */
function renderPage(
  searchParams: LedgerSearchParams,
  { managed = false }: { managed?: boolean } = {},
) {
  const commodityReads: Record<string, unknown>[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const reply = (data: object) => {
            setTimeout(() => {
              observer.next({ data });
              observer.complete();
            });
          };
          switch (operation.operationName) {
            case "GetLedgerManagedPrices":
              return reply({
                getLedgerManagedPrices: managed ? [managedSource] : [],
              });
            case "RefreshLedgerManagedPrices":
              return reply({
                refreshLedgerManagedPrices: [
                  { ...managedSource, freshness: "recent" },
                ],
              });
            case "GetLedgerCommodities":
              commodityReads.push({ ...operation.variables });
              return reply({ getLedgerCommodities: [] });
          }
        }),
    ),
  });
  clients.push(client);
  render(
    <ApolloProvider client={client}>
      <LedgerSearchParamsContext.Provider
        value={{ searchParams, setSearchParams: vi.fn() }}
      >
        <CommoditiesPage />
      </LedgerSearchParamsContext.Provider>
    </ApolloProvider>,
  );
  return { commodityReads };
}

describe("Commodities under the Time filter", () => {
  it("reads prices for the Time window only", async () => {
    const { commodityReads } = renderPage({
      time: "2016",
      account: "Assets:Bank",
      filter: "#trip",
    });
    await waitFor(() => expect(commodityReads).toHaveLength(1));
    expect(commodityReads[0]).toEqual({ ledgerId: "demo/books", time: "2016" });
  });

  it("says the period has no prices when the window is empty", async () => {
    renderPage({ time: "2030", account: "", filter: "" });
    expect(
      await screen.findByText(
        "This ledger records no prices in the selected period. Clear the Time filter to see its whole price history.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "This ledger records no commodity prices, so there is no exchange-rate history to show.",
      ),
    ).not.toBeInTheDocument();
  });

  it("says the ledger records no prices when no filter is set", async () => {
    renderPage({ time: "", account: "", filter: "" });
    expect(
      await screen.findByText(
        "This ledger records no commodity prices, so there is no exchange-rate history to show.",
      ),
    ).toBeInTheDocument();
  });

  it("re-reads the same window after refreshing managed prices", async () => {
    const { commodityReads } = renderPage(
      { time: "2016", account: "", filter: "" },
      { managed: true },
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Refresh prices" }),
    );
    await waitFor(() => expect(commodityReads).toHaveLength(2));
    expect(commodityReads[1]).toEqual({ ledgerId: "demo/books", time: "2016" });
  });
});
