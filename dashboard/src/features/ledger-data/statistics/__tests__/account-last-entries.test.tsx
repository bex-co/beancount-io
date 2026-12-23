import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { AccountLastEntries } from "../account-last-entries";
import * as apolloClient from "@apollo/client/react";
import type { GetLedgerAccountLastEntriesQuery } from "@/graphql/definitions";
import type { MockQueryResult } from "@/test/mocks/apollo";

const route = vi.hoisted(() => ({ search: {} as Record<string, unknown> }));

// Mock dependencies
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({
    ledgerOwner: "open_ledger",
    ledgerName: "example",
  }),
  useSearch: () => route.search,
  useNavigate:
    () =>
    ({
      search,
    }: {
      search: (prev: typeof route.search) => typeof route.search;
    }) => {
      route.search = search(route.search);
    },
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

// Mock Apollo Client
vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({ searchParams: route.search }),
}));

afterEach(() => {
  route.search = {};
});

// Type-safe mock function for useQuery
function mockUseQueryReturn(
  result: MockQueryResult<GetLedgerAccountLastEntriesQuery>,
): MockQueryResult<GetLedgerAccountLastEntriesQuery> {
  return result;
}

// Helper to create mock data with account entries
function createAccountEntriesMockData(
  entries: Array<{
    account: string;
    date: string | null;
    balance: Record<string, unknown>;
    entryHash?: string | null;
  }>,
): MockQueryResult<GetLedgerAccountLastEntriesQuery> {
  return mockUseQueryReturn({
    data: {
      getLedgerAccountLastEntries: entries.map((e) => ({
        __typename: "AccountLastEntry" as const,
        account: e.account,
        date: e.date,
        balance: e.balance,
        entryHash: e.entryHash ?? null,
      })),
    },
    loading: false,
    error: undefined,
  });
}

describe("AccountLastEntries", () => {
  it("opens in account order and sorts dates in both directions from the keyboard", async () => {
    const recent = "Liabilities:US:Chase:Slate";
    const intermediate = "Assets:US:BofA:Checking";
    const oldest = "Assets:US:BofA";
    const tied = "Assets:US:Vanguard";
    const undated = "Assets:US:Undated";
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        { account: recent, date: "2017-09-08", balance: { USD: "-2703.29" } },
        { account: tied, date: "2015-01-01T23:00:00Z", balance: {} },
        {
          account: intermediate,
          date: "2017-09-07",
          balance: { USD: "2754.06" },
        },
        { account: undated, date: null, balance: {} },
        { account: oldest, date: "2015-01-01", balance: {} },
      ]),
    );
    const user = userEvent.setup();

    render(<AccountLastEntries ledgerId="open_ledger/example" />);

    const table = within(
      screen.getByRole("table", { name: "Account Last Entries" }),
    );
    const accounts = () =>
      table
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.firstElementChild?.textContent);
    expect(accounts()).toEqual([oldest, intermediate, undated, tied, recent]);
    const accountHeader = table.getByRole("columnheader", { name: "Account" });
    const dateHeader = table.getByRole("columnheader", {
      name: "Last Entry Date",
    });
    expect(accountHeader).toHaveAttribute("aria-sort", "ascending");
    expect(dateHeader).not.toHaveAttribute("aria-sort");

    const accountSort = within(accountHeader).getByRole("button", {
      name: "Account",
    });
    await user.tab();
    expect(accountSort).toHaveFocus();
    await user.tab();
    const sort = within(dateHeader).getByRole("button", {
      name: "Last Entry Date",
    });
    expect(sort).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(accounts()).toEqual([oldest, tied, intermediate, recent, undated]);
    expect(dateHeader).toHaveAttribute("aria-sort", "ascending");
    expect(accountHeader).not.toHaveAttribute("aria-sort");

    await user.keyboard(" ");
    expect(accounts()).toEqual([recent, intermediate, oldest, tied, undated]);
    expect(dateHeader).toHaveAttribute("aria-sort", "descending");
    expect(sort).toHaveFocus();

    await user.tab({ shift: true });
    expect(accountSort).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(accounts()).toEqual([oldest, intermediate, undated, tied, recent]);
    expect(accountHeader).toHaveAttribute("aria-sort", "ascending");
    expect(dateHeader).not.toHaveAttribute("aria-sort");

    await user.keyboard(" ");
    expect(accounts()).toEqual([recent, tied, undated, intermediate, oldest]);
    expect(accountHeader).toHaveAttribute("aria-sort", "descending");
    expect(accountSort).toHaveFocus();
  });

  it("keeps the chosen date order when a new Time scope replaces the page", async () => {
    const user = userEvent.setup();
    const data = createAccountEntriesMockData([
      { account: "Assets:Cash", date: "2017-02-07", balance: {} },
      { account: "Assets:Savings", date: "2017-09-02", balance: {} },
    ]);
    vi.mocked(apolloClient.useQuery).mockReturnValue(data);
    const page = <AccountLastEntries ledgerId="open_ledger/example" />;
    const initial = render(page);
    const dateSort = screen.getByRole("button", { name: "Last Entry Date" });
    await user.click(dateSort);
    await user.click(dateSort);
    expect(dateSort.closest("th")).toHaveAttribute("aria-sort", "descending");

    route.search = { ...route.search, time: 2017 };
    initial.unmount();
    render(page);

    expect(
      screen.getByRole("columnheader", { name: "Last Entry Date" }),
    ).toHaveAttribute("aria-sort", "descending");
    const table = within(
      screen.getByRole("table", { name: "Account Last Entries" }),
    );
    expect(table.getAllByRole("row")[1]).toHaveTextContent("Assets:Savings");
  });

  it("should render with responsive table structure when data is loaded", () => {
    // Mock successful data query
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        {
          account: "Assets:Bank:Checking",
          date: "2025-10-18",
          balance: { USD: "1000.00" },
        },
        {
          account: "Expenses:Food",
          date: "2025-10-17",
          balance: { USD: "500.00" },
        },
      ]),
    );

    const { container } = render(<AccountLastEntries ledgerId="test-id" />);

    // Verify the responsive wrapper structure exists
    const overflowContainer = container.querySelector(
      ".overflow-hidden .overflow-x-auto",
    );
    expect(overflowContainer).toBeInTheDocument();

    const dateHeader = screen.getByRole("columnheader", {
      name: "Last Entry Date",
    });
    expect(dateHeader).toHaveClass("whitespace-normal", "sm:whitespace-nowrap");
    expect(dateHeader).not.toHaveClass("whitespace-nowrap");
    for (const name of ["Account", "Balance"]) {
      expect(screen.getByRole("columnheader", { name })).toHaveClass(
        "whitespace-nowrap",
      );
    }
    for (const name of ["2025-10-18", "2025-10-17"]) {
      expect(screen.getByRole("cell", { name })).toHaveClass(
        "whitespace-nowrap",
      );
    }

    // Verify data is rendered
    expect(screen.getByText("Assets:Bank:Checking")).toBeInTheDocument();
    expect(screen.getByText("Expenses:Food")).toBeInTheDocument();
  });

  it("exposes each account destination as a keyboard-reachable link", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        {
          account: "Liabilities:US:Chase:Slate",
          date: "2024-01-15",
          balance: { USD: 100 },
        },
      ]),
    );

    render(<AccountLastEntries ledgerId="open_ledger/example" />);

    const link = screen.getByRole("link", {
      name: "Liabilities:US:Chase:Slate",
    });
    expect(link).toHaveAttribute(
      "data-to",
      "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
    );
    expect(JSON.parse(link.getAttribute("data-params") ?? "{}")).toEqual({
      ledgerOwner: "open_ledger",
      ledgerName: "example",
      accountName: "Liabilities:US:Chase:Slate",
    });
  });

  // `break-all` broke "Assets:Crypto:Coinbase:USD" as "Asset / s:Cryp / to:Coi
  // / nbase: / USD" in a narrow column (w5/1241): a name wraps after a colon.
  it("breaks an account name only after a colon", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        {
          account: "Assets:Crypto:Wallet:MetaMask:ETH",
          date: "2026-09-16",
          balance: { ETH: "4.00995" },
        },
      ]),
    );

    render(<AccountLastEntries ledgerId="open_ledger/crypto-example" />);

    const link = screen.getByRole("link", {
      name: "Assets:Crypto:Wallet:MetaMask:ETH",
    });
    const cell = link.closest("td");
    expect(cell).not.toHaveClass("break-all");
    const breaks = [...link.querySelectorAll("wbr")];
    expect(breaks).toHaveLength(4);
    for (const wbr of breaks) {
      expect(wbr.previousSibling?.textContent).toMatch(/:$/);
    }
  });

  it("rounds an ISO quotient and keeps the recorded balance precision", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        {
          account: "Assets:Split",
          date: "2026-09-16",
          balance: { USD: "3.333333333333333333333333333" },
        },
        {
          account: "Assets:Subcent",
          date: "2026-09-16",
          balance: { USD: "0.0040" },
        },
        {
          account: "Assets:Token",
          date: "2026-09-16",
          balance: { ETH: "0.002345678901234567" },
        },
      ]),
    );

    render(<AccountLastEntries ledgerId="open_ledger/example" />);

    for (const amount of [
      "3.33 USD",
      "0.0040 USD",
      "0.002345678901234567 ETH",
    ]) {
      expect(screen.getByText(amount)).toBeVisible();
    }
  });

  it("links each last-entry date to that entry's page, as Fava links it to the entry", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        {
          account: "Assets:Bank",
          date: "2024-01-12",
          balance: { USD: "-6.00" },
          entryHash: "0f3c9a6e2b7d41c8a5e6f7a8b9c0d1e2:1",
        },
      ]),
    );

    render(<AccountLastEntries ledgerId="open_ledger/example" />);

    const link = screen.getByRole("link", { name: "2024-01-12" });
    expect(link).toHaveAttribute(
      "data-to",
      "/ledger/$ledgerOwner/$ledgerName/entry/$entryHash",
    );
    expect(JSON.parse(link.getAttribute("data-params") ?? "{}")).toEqual({
      ledgerOwner: "open_ledger",
      ledgerName: "example",
      entryHash: "0f3c9a6e2b7d41c8a5e6f7a8b9c0d1e2:1",
    });
  });

  it("shows the date as text when the API names no entry", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        { account: "Assets:Bank", date: "2024-01-12", balance: {} },
      ]),
    );

    render(<AccountLastEntries ledgerId="open_ledger/example" />);

    expect(screen.getByText("2024-01-12")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "2024-01-12" }),
    ).not.toBeInTheDocument();
  });

  it("should render loading state with responsive skeleton", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      mockUseQueryReturn({
        data: undefined,
        loading: true,
        error: undefined,
      }),
    );

    render(<AccountLastEntries ledgerId="test-id" />);

    // Verify loading state is rendered
    expect(screen.getByText("Loading data...")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Last Entry Date" }),
    ).toHaveClass("whitespace-normal", "sm:whitespace-nowrap");
  });

  it("should render error state when query fails", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      mockUseQueryReturn({
        data: undefined,
        loading: false,
        error: new Error("Query failed"),
      }),
    );

    render(<AccountLastEntries ledgerId="test-id" />);

    // Verify error state is rendered
    expect(
      screen.getByText("Failed to load account entries"),
    ).toBeInTheDocument();
  });

  describe("Card component removal refactoring", () => {
    it("should use div wrapper instead of Card component", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createAccountEntriesMockData([
          {
            account: "Assets:Bank:Checking",
            date: "2025-10-18",
            balance: { USD: "1000.00" },
          },
        ]),
      );

      const { container } = render(<AccountLastEntries ledgerId="test-id" />);

      // Verify NO Card component is present (Card components would have specific data attributes or classes)
      // Card components typically have classes like "rounded-lg", "border", "shadow-sm" together
      const rootDiv = container.querySelector("div > div");
      expect(rootDiv).toBeInTheDocument();

      // Ensure it's a simple div, not a Card
      expect(rootDiv?.getAttribute("data-slot")).not.toBe("card");
    });

    it("uses a level-two heading for the section", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createAccountEntriesMockData([
          {
            account: "Assets:Bank:Checking",
            date: "2025-10-18",
            balance: { USD: "1000.00" },
          },
        ]),
      );

      render(<AccountLastEntries ledgerId="test-id" />);

      // Find the title element
      const title = screen.getByRole("heading", {
        level: 2,
        name: "Account Last Entries",
      });
      expect(title.className).toContain("font-semibold");
      expect(title.className).toContain("mb-2");
    });

    it("should use paragraph for description instead of CardDescription", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createAccountEntriesMockData([
          {
            account: "Assets:Bank:Checking",
            date: "2025-10-18",
            balance: { USD: "1000.00" },
          },
        ]),
      );

      render(<AccountLastEntries ledgerId="test-id" />);

      // Find the description paragraph
      const description = screen.getByText(
        // Count-neutral: the old wording read "for 1 Accounts".
        /Last entry date and balance per account \(1\)/,
      );

      // Verify it's a p element, not a CardDescription component
      expect(description.tagName).toBe("P");
      expect(description.className).toContain("text-sm");
      expect(description.className).toContain("text-muted-foreground");
      expect(description.className).toContain("mb-4");
    });

    it("should not have CardHeader or CardContent wrappers", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createAccountEntriesMockData([
          {
            account: "Assets:Bank:Checking",
            date: "2025-10-18",
            balance: { USD: "1000.00" },
          },
        ]),
      );

      const { container } = render(<AccountLastEntries ledgerId="test-id" />);

      // Verify no elements with card-header or card-content data attributes
      expect(
        container.querySelector('[data-slot="card-header"]'),
      ).not.toBeInTheDocument();
      expect(
        container.querySelector('[data-slot="card-content"]'),
      ).not.toBeInTheDocument();
    });

    it("should maintain consistent structure in loading state", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        mockUseQueryReturn({
          data: undefined,
          loading: true,
          error: undefined,
        }),
      );

      render(<AccountLastEntries ledgerId="test-id" />);

      // The loading title has the same level.
      expect(
        screen.getByRole("heading", { level: 2, name: "Account Last Entries" }),
      ).toBeVisible();

      // Verify p description in loading state
      const description = screen.getByText("Loading data...");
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

      render(<AccountLastEntries ledgerId="test-id" />);

      // The error still has a level-two title.
      expect(
        screen.getByRole("heading", { level: 2, name: "Error" }),
      ).toBeVisible();

      // Verify p description in error state
      const description = screen.getByText("Failed to load account entries");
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
        createAccountEntriesMockData([
          { account: "Assets:Bank", date: "2025-01-01", balance: "10 USD" },
        ]),
      );

      const { container } = render(<AccountLastEntries ledgerId="test-id" />);

      const table = screen.getByRole("table", { name: "Account Last Entries" });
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

      render(<AccountLastEntries ledgerId="test-id" />);

      expect(
        screen.getByRole("table", { name: "Account Last Entries" }),
      ).toBeInTheDocument();
    });
  });
});

describe("AccountLastEntries balance precision", () => {
  /**
   * These are unit quantities. Running them through a locale number formatter
   * rounded 4.00995 ETH to 4.01 — a quantity the reader cannot reconcile
   * against Holdings, which shows the same account losslessly.
   */
  function renderBalance(balance: Record<string, string> | null) {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createAccountEntriesMockData([
        {
          account: "Assets:Crypto:Wallet:MetaMask:ETH",
          date: "2026-09-16",
          balance,
        },
      ]),
    );
    return render(<AccountLastEntries ledgerId="test-id" />);
  }

  it("keeps the reproduced ETH quantity exact", () => {
    renderBalance({ ETH: "4.00995" });
    expect(screen.getByText("4.00995 ETH")).toBeInTheDocument();
    expect(screen.queryByText("4.01 ETH")).not.toBeInTheDocument();
  });

  // Every digit stays; a large amount is grouped in the reader's locale, as
  // Overview writes it (w2/119).
  it.each([
    ["0.072", "BTC", "0.072"],
    ["0.00000001", "BTC", "0.00000001"],
    ["1234567.891234", "USD", "1,234,567.891234"],
    ["-2.000005", "ETH", "-2.000005"],
  ])("keeps %s %s exact", (amount, currency, shown) => {
    renderBalance({ [currency]: amount });
    expect(screen.getByText(`${shown} ${currency}`)).toBeInTheDocument();
  });

  it("labels each currency of a multi-unit balance", () => {
    renderBalance({ ETH: "4.00995", USD: "1200.50" });
    expect(screen.getByText("4.00995 ETH")).toBeInTheDocument();
    expect(screen.getByText("1,200.50 USD")).toBeInTheDocument();
  });

  it("tells a computed zero apart from an absent balance", () => {
    const { unmount } = renderBalance({});
    expect(screen.getByText("0")).toBeInTheDocument();
    unmount();

    renderBalance(null);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("N/A")).not.toBeInTheDocument();
  });

  // The rows around an empty balance read "۸۵۵٫۸۳ USD" in Persian; the zero
  // used to stay a Latin "0" (w5/1220).
  describe("in the reader's language", () => {
    afterEach(() => i18n.changeLanguage("en"));

    it.each([
      ["fa", "۰"],
      ["en", "0"],
    ])("writes an empty balance in %s as %s", async (language, shown) => {
      await i18n.changeLanguage(language);
      renderBalance({});
      expect(screen.getByRole("cell", { name: shown })).toBeInTheDocument();
    });

    it("writes Persian digits for an amount beside the zero", async () => {
      await i18n.changeLanguage("fa");
      renderBalance({ USD: "855.83" });
      expect(screen.getByText("۸۵۵٫۸۳ USD")).toBeInTheDocument();
    });
  });
});

describe("AccountLastEntries without a date", () => {
  it("shows the dashboard's placeholder, not an English N/A", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      mockUseQueryReturn({
        data: {
          getLedgerAccountLastEntries: [
            {
              __typename: "AccountLastEntry",
              account: "Assets:Bank",
              date: null,
              balance: { USD: "1.00" },
              entryHash: null,
            },
          ],
        },
        loading: false,
        error: undefined,
      }),
    );

    render(<AccountLastEntries ledgerId="test-id" />);

    const cells = screen.getAllByRole("cell");
    expect(cells[1]).toHaveTextContent(/^—$/);
    expect(screen.queryByText("N/A")).not.toBeInTheDocument();
  });
});
