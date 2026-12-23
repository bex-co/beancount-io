import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RouterContext } from "@/common/types/router-context";
import { Route } from "@/routes/ledger.$ledgerOwner.$ledgerName.statistics";
import LedgerStatisticsPage from "../index";
import { statisticsLoader } from "../loader";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ ledgerOwner: "open_ledger", ledgerName: "books" }),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { time: "2025", filter: "", account: "" },
    setSearchParams: vi.fn(),
  }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "Books", ledgerData: { options: {} } }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

const RESULTS: Record<string, object> = {
  GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash"] },
  GetLedgerPostingsPerAccount: {
    getLedgerPostingsPerAccount: [
      { __typename: "PostingsPerAccount", account: "Assets:Cash", count: 3 },
    ],
  },
  GetLedgerAccountLastEntries: {
    getLedgerAccountLastEntries: [
      {
        __typename: "AccountLastEntry",
        date: "2025-12-31",
        balance: { USD: "10.00" },
        account: "Assets:Cash",
        entryHash: "5b0e1c2d3a4f40b8a9c7d6e5f4a3b2c1",
      },
    ],
  },
  GetLedgerEntriesCountPerType: {
    getLedgerEntriesCountPerType: [
      { __typename: "EntriesByType", type: "Transaction", number: 4 },
    ],
  },
};

/** A client whose network answers each read, or fails the one named. */
function statisticsClient(failing?: string) {
  const sent: string[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          sent.push(operation.operationName);
          if (operation.operationName === failing) {
            observer.error(new TypeError("Failed to fetch"));
            return;
          }
          observer.next({ data: RESULTS[operation.operationName] });
          observer.complete();
        }),
    ),
  });
  clients.push(client);
  return { client, sent };
}

function load(client: ApolloClient, abortController = new AbortController()) {
  return statisticsLoader({
    params: { ledgerOwner: "open_ledger", ledgerName: "books" },
    context: { client } as unknown as RouterContext,
    deps: { time: "2025", filter: "", account: "" },
    abortController,
    preload: false,
    cause: "enter",
    location: {} as never,
  });
}

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
});

const STATISTICS_READS = [
  "GetLedgerPostingsPerAccount",
  "GetLedgerAccountLastEntries",
  "GetLedgerEntriesCountPerType",
];

/**
 * A cold load drew eight-row skeletons, then each table at the ledger's own
 * length, pushing the tables below it down the page (CLS 0.22–0.35,
 * w3-routine/694). The route now reads all three first.
 */
describe("Statistics route loader", () => {
  it("routes Statistics through the loader with the shared filters", () => {
    expect(Route.options.loader).toBe(statisticsLoader);
    const loaderDeps = Route.options.loaderDeps as unknown as (opts: {
      search: Record<string, unknown>;
    }) => unknown;
    expect(
      loaderDeps({
        search: {
          time: 2025,
          filter: "#trip",
          lang: "de",
          lastEntrySort: "date-desc",
        },
      }),
    ).toEqual({ time: "2025", filter: "#trip", account: "" });
  });

  it("caches every table, so the page's first render draws them loaded", async () => {
    const { client, sent } = statisticsClient();
    await load(client);
    expect([...sent].sort()).toEqual([...STATISTICS_READS].sort());

    const { container } = render(
      <ApolloProvider client={client}>
        <LedgerStatisticsPage />
      </ApolloProvider>,
    );

    // Synchronously after mounting: no skeleton, each table at its loaded
    // length (a header row and the one account or type).
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    for (const name of [
      "Postings per Account",
      "Account Last Entries",
      "Entries Count by Type",
    ]) {
      const table = screen.getByRole("table", { name });
      expect(within(table).getAllByRole("row")).toHaveLength(2);
    }
    // The sections read from the cache instead of asking again.
    expect(sent.filter((op) => STATISTICS_READS.includes(op))).toHaveLength(3);
    // The account list then links the postings row, and nothing reads again.
    const postings = screen.getByRole("table", {
      name: "Postings per Account",
    });
    expect(await within(postings).findByRole("link")).toBeInTheDocument();
    expect(sent.filter((op) => STATISTICS_READS.includes(op))).toHaveLength(3);
  });

  it("leaves a failed read to its section instead of failing the route", async () => {
    const { client } = statisticsClient("GetLedgerAccountLastEntries");
    await expect(load(client)).resolves.toBeUndefined();
  });

  it("starts no read for a reader who has already left", async () => {
    const { client, sent } = statisticsClient();
    const abortController = new AbortController();
    abortController.abort();
    await load(client, abortController);
    expect(sent).toEqual([]);
  });
});
