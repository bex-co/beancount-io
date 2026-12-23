import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { PostingsPerAccount } from "../postings-per-account";
import * as apolloClient from "@apollo/client/react";
import {
  GetLedgerAccountsDocument,
  GetLedgerPostingsPerAccountDocument,
  type GetLedgerPostingsPerAccountQuery,
} from "@/graphql/definitions";
import type { MockQueryResult } from "@/test/mocks/apollo";

vi.mock("@/common/hooks/use-format-number", () => ({
  useFormatNumber: () => (v: number) => String(v),
}));

const searchParams = {
  account: "",
  filter: "",
  time: "",
};

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({
    ledgerOwner: "open_ledger",
    ledgerName: "crypto-example",
  }),
  Link: ({
    children,
    to,
    params,
    className,
  }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
    className?: string;
  }) => (
    <a
      href="#"
      data-to={to}
      data-params={JSON.stringify(params)}
      className={className}
    >
      {children}
    </a>
  ),
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams,
    setSearchParams: vi.fn(),
  }),
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

function mockUseQueryReturn(
  result: MockQueryResult<GetLedgerPostingsPerAccountQuery>,
): MockQueryResult<GetLedgerPostingsPerAccountQuery> {
  return result;
}

function createRowsMockData(
  rows: Array<{ account: string; count: number }>,
): MockQueryResult<GetLedgerPostingsPerAccountQuery> {
  return mockUseQueryReturn({
    data: {
      getLedgerPostingsPerAccount: rows.map((row) => ({
        __typename: "PostingsPerAccount" as const,
        account: row.account,
        count: row.count,
      })),
    },
    loading: false,
    error: undefined,
  });
}

function mockPostingsWithAccounts(
  rows: Array<{ account: string; count: number }>,
  accounts: string[],
) {
  vi.mocked(apolloClient.useQuery).mockImplementation(
    (query) =>
      (query === GetLedgerAccountsDocument
        ? { data: { getLedgerAccounts: accounts } }
        : createRowsMockData(rows)) as ReturnType<typeof apolloClient.useQuery>,
  );
}

describe("PostingsPerAccount", () => {
  beforeEach(() => {
    searchParams.account = "";
    searchParams.filter = "";
    searchParams.time = "";
    vi.mocked(apolloClient.useQuery).mockClear();
  });

  it("retains its section heading when the query returns no postings", () => {
    mockPostingsWithAccounts([], []);
    render(<PostingsPerAccount ledgerId="test-id" />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Postings per Account" }),
    ).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("requests the filtered postings read with ledger search params", () => {
    searchParams.account = "Liabilities:Crypto:Binance:Margin";
    searchParams.time = "2025";
    searchParams.filter = "#crypto";
    vi.mocked(apolloClient.useQuery).mockReturnValue(createRowsMockData([]));

    render(<PostingsPerAccount ledgerId="open_ledger/crypto-example" />);

    expect(apolloClient.useQuery).toHaveBeenCalledWith(
      GetLedgerPostingsPerAccountDocument,
      expect.objectContaining({
        variables: {
          ledgerId: "open_ledger/crypto-example",
          account: "Liabilities:Crypto:Binance:Margin",
          time: "2025",
          filter: "#crypto",
        },
        skip: false,
      }),
    );
  });

  it("renders the Margin counterpart posting counts", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createRowsMockData([
        { account: "Assets:Crypto:Binance:BTC", count: 1 },
        { account: "Assets:Crypto:Binance:USD", count: 1 },
        { account: "Liabilities:Crypto:Binance:Margin", count: 2 },
      ]),
    );

    const { container } = render(
      <PostingsPerAccount ledgerId="open_ledger/crypto-example" />,
    );

    expect(
      container.querySelector(".overflow-hidden .overflow-x-auto"),
    ).toBeInTheDocument();
    expect(screen.getByText("Assets:Crypto:Binance:BTC")).toBeInTheDocument();
    expect(screen.getByText("Assets:Crypto:Binance:USD")).toBeInTheDocument();
    expect(
      screen.getByText("Liabilities:Crypto:Binance:Margin"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("1")).toHaveLength(2);
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(
      screen.getByText("Postings count per account (3)"),
    ).toBeInTheDocument();
  });

  it("keeps a generated equity label and count without an account link", () => {
    searchParams.time = "2025";
    mockPostingsWithAccounts(
      [
        { account: "Equity:Earnings:Previous", count: 2 },
        { account: "Equity:Opening-Balances", count: 5 },
      ],
      ["Equity:Opening-Balances"],
    );

    render(<PostingsPerAccount ledgerId="open_ledger/crypto-example" />);

    const generated = screen.getByRole("row", {
      name: /Equity:Earnings:Previous/,
    });
    expect(within(generated).queryByRole("link")).toBeNull();
    expect(within(generated).getByText("2")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Equity:Opening-Balances" }),
    ).toBeVisible();
    expect(apolloClient.useQuery).toHaveBeenCalledWith(
      GetLedgerAccountsDocument,
      expect.objectContaining({
        variables: { ledgerId: "open_ledger/crypto-example" },
      }),
    );
  });

  it("renders loading state with responsive skeleton", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      mockUseQueryReturn({
        data: undefined,
        loading: true,
        error: undefined,
      }),
    );

    render(<PostingsPerAccount ledgerId="test-id" />);

    expect(screen.getByText("Loading query results...")).toBeInTheDocument();
    expect(screen.getByText("Postings per Account")).toBeInTheDocument();
  });

  it("renders localized error state when query fails", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      mockUseQueryReturn({
        data: undefined,
        loading: false,
        error: new Error("Query failed"),
      }),
    );

    render(<PostingsPerAccount ledgerId="test-id" />);

    expect(
      screen.getByText("Failed to load postings data"),
    ).toBeInTheDocument();
    expect(screen.getByText("Failed to Load Data")).toBeInTheDocument();
    expect(
      screen.getByText("Something went wrong. Please try again."),
    ).toBeInTheDocument();
  });

  it("renders an honest zero-result state", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(createRowsMockData([]));

    render(<PostingsPerAccount ledgerId="test-id" />);

    expect(screen.getByText("No data available")).toBeInTheDocument();
    expect(
      screen.getByText("No results returned from query"),
    ).toBeInTheDocument();
  });

  it("exposes an opened account as a keyboard-reachable link", () => {
    mockPostingsWithAccounts(
      [{ account: "Assets:Bank:Checking", count: 150 }],
      ["Assets:Bank:Checking"],
    );

    render(<PostingsPerAccount ledgerId="open_ledger/crypto-example" />);

    const link = screen.getByRole("link", { name: "Assets:Bank:Checking" });
    expect(link).toHaveAttribute(
      "data-to",
      "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
    );
    expect(JSON.parse(link.getAttribute("data-params") ?? "{}")).toEqual({
      ledgerOwner: "open_ledger",
      ledgerName: "crypto-example",
      accountName: "Assets:Bank:Checking",
    });
  });

  // `break-all` split "Assets:Crypto:Wallet:MetaMask:COMP" as "…:CO / MP"
  // (w5/1241): linked or not, a name wraps only after a colon.
  it.each([
    ["an opened account", ["Assets:Crypto:Wallet:MetaMask:COMP"]],
    ["a generated label", []],
  ])("breaks %s only after a colon", (_, accounts) => {
    mockPostingsWithAccounts(
      [{ account: "Assets:Crypto:Wallet:MetaMask:COMP", count: 3 }],
      accounts,
    );

    render(<PostingsPerAccount ledgerId="open_ledger/crypto-example" />);

    const cell = screen.getAllByRole("cell")[0];
    expect(cell).toHaveTextContent("Assets:Crypto:Wallet:MetaMask:COMP");
    expect(cell).not.toHaveClass("break-all");
    const breaks = [...cell.querySelectorAll("wbr")];
    expect(breaks).toHaveLength(4);
    for (const wbr of breaks) {
      expect(wbr.previousSibling?.textContent).toMatch(/:$/);
    }
  });

  describe("Card component removal refactoring", () => {
    it("should use div wrapper instead of Card component", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createRowsMockData([{ account: "Assets:Bank:Checking", count: 150 }]),
      );

      const { container } = render(<PostingsPerAccount ledgerId="test-id" />);
      const rootDiv = container.querySelector("div > div");
      expect(rootDiv).toBeInTheDocument();
      expect(rootDiv?.getAttribute("data-slot")).not.toBe("card");
    });

    it("uses a level-two heading for the section", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createRowsMockData([{ account: "Assets:Bank:Checking", count: 150 }]),
      );

      render(<PostingsPerAccount ledgerId="test-id" />);

      const title = screen.getByRole("heading", {
        level: 2,
        name: "Postings per Account",
      });
      expect(title.className).toContain("font-semibold");
      expect(title.className).toContain("mb-2");
    });

    it("should use paragraph for description instead of CardDescription", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createRowsMockData([{ account: "Assets:Bank:Checking", count: 150 }]),
      );

      render(<PostingsPerAccount ledgerId="test-id" />);

      const description = screen.getByText("Postings count per account (1)");
      expect(description.tagName).toBe("P");
      expect(description.className).toContain("text-sm");
      expect(description.className).toContain("text-muted-foreground");
      expect(description.className).toContain("mb-4");
    });

    it("should maintain consistent structure in loading state", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        mockUseQueryReturn({
          data: undefined,
          loading: true,
          error: undefined,
        }),
      );

      render(<PostingsPerAccount ledgerId="test-id" />);

      expect(
        screen.getByRole("heading", { level: 2, name: "Postings per Account" }),
      ).toBeVisible();

      const description = screen.getByText("Loading query results...");
      expect(description.tagName).toBe("P");
      expect(description.className).toContain("text-sm");
      expect(description.className).toContain("text-muted-foreground");
    });

    it("should maintain consistent structure in error state", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        mockUseQueryReturn({
          data: undefined,
          loading: false,
          error: new Error("Query failed"),
        }),
      );

      render(<PostingsPerAccount ledgerId="test-id" />);

      expect(
        screen.getByRole("heading", { level: 2, name: "Error" }),
      ).toBeVisible();

      const description = screen.getByText("Failed to load postings data");
      expect(description.tagName).toBe("P");
      expect(description.className).toContain("text-sm");
      expect(description.className).toContain("text-muted-foreground");
    });
  });
  describe("table name", () => {
    // Three Statistics tables share a page with near-identical columns, so the
    // heading has to name the table itself — not merely sit above it. Both
    // states render their own heading-and-table pair, so both are checked.
    it("names its table once the data has settled", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createRowsMockData([{ account: "Assets:Bank", count: 4 }]),
      );

      const { container } = render(<PostingsPerAccount ledgerId="test-id" />);

      const table = screen.getByRole("table", { name: "Postings per Account" });
      expect(table).toBeInTheDocument();
      for (const id of (table.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .filter(Boolean)) {
        expect(container.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      }
    });

    it("names its skeleton table while loading", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        mockUseQueryReturn({
          data: undefined,
          loading: true,
          error: undefined,
        }),
      );

      render(<PostingsPerAccount ledgerId="test-id" />);

      expect(
        screen.getByRole("table", { name: "Postings per Account" }),
      ).toBeInTheDocument();
    });
  });
});
