import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { EntriesCountByType } from "../entries-count-by-type";
import * as apolloClient from "@apollo/client/react";
import type { GetLedgerEntriesCountPerTypeQuery } from "@/graphql/definitions";
import type { MockQueryResult } from "@/test/mocks/apollo";

vi.mock("@/common/hooks/use-format-number", () => ({
  useFormatNumber: () => (v: number) => String(v),
}));

// Mock Apollo Client
vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

// Type-safe mock function for useQuery
function mockUseQueryReturn(
  result: MockQueryResult<GetLedgerEntriesCountPerTypeQuery>,
): MockQueryResult<GetLedgerEntriesCountPerTypeQuery> {
  return result;
}

// Helper to create mock data with entries
function createEntriesMockData(
  entries: Array<{ type: string; number: number }>,
): MockQueryResult<GetLedgerEntriesCountPerTypeQuery> {
  return mockUseQueryReturn({
    data: {
      getLedgerEntriesCountPerType: entries.map((e) => ({
        __typename: "EntriesByType" as const,
        type: e.type,
        number: e.number,
      })),
    },
    loading: false,
    error: undefined,
  });
}

describe("EntriesCountByType", () => {
  it("should render with responsive table structure when data is loaded", () => {
    // Mock successful data query
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createEntriesMockData([
        { type: "Transaction", number: 100 },
        { type: "Balance", number: 20 },
      ]),
    );

    const { container } = render(<EntriesCountByType ledgerId="test-id" />);

    // Verify the responsive wrapper structure exists
    const overflowContainer = container.querySelector(
      ".overflow-hidden .overflow-x-auto",
    );
    expect(overflowContainer).toBeInTheDocument();

    // Verify table headers have whitespace-nowrap
    const headers = screen.getAllByRole("columnheader");
    headers.forEach((header) => {
      expect(header.className).toContain("whitespace-nowrap");
    });

    // Verify data is rendered
    expect(screen.getByText("Transaction")).toBeInTheDocument();
    expect(screen.getByText("Balance")).toBeInTheDocument();
  });

  it("should render loading state with responsive skeleton", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      mockUseQueryReturn({
        data: undefined,
        loading: true,
        error: undefined,
      }),
    );

    render(<EntriesCountByType ledgerId="test-id" />);

    // Verify loading state is rendered
    expect(screen.getByText("Loading entry statistics...")).toBeInTheDocument();
  });

  it("should render error state when query fails", () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      mockUseQueryReturn({
        data: undefined,
        loading: false,
        error: new Error("Query failed"),
      }),
    );

    render(<EntriesCountByType ledgerId="test-id" />);

    // Verify error state is rendered
    expect(
      screen.getByText("Failed to load entries statistics"),
    ).toBeInTheDocument();
  });

  describe("zero-count periods", () => {
    const ALL_TYPES = [
      "Transaction",
      "Balance",
      "Open",
      "Close",
      "Commodity",
      "Pad",
      "Event",
      "Query",
      "Price",
      "Note",
      "Document",
      "Custom",
    ];

    it("renders a not-applicable marker instead of NaN% for a zero-filled period", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData(ALL_TYPES.map((type) => ({ type, number: 0 }))),
      );

      render(<EntriesCountByType ledgerId="test-id" />);

      expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
      const markers = screen.getAllByLabelText("Not applicable");
      expect(markers).toHaveLength(ALL_TYPES.length);
      markers.forEach((marker) => expect(marker).toHaveTextContent("—"));
      expect(screen.getByText("Entries: 0 · Types: 0")).toBeInTheDocument();
    });

    it("renders no rows and no NaN for an empty entries array", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData([]),
      );

      render(<EntriesCountByType ledgerId="test-id" />);

      expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
      expect(screen.queryAllByLabelText("Not applicable")).toHaveLength(0);
      expect(screen.getByText("Entries: 0 · Types: 0")).toBeInTheDocument();
    });

    it("counts only the types the ledger has, and lists them before the zero rows (w5/1250)", () => {
      // The repro ledger: 12 Open, 16 Transaction and 1 Balance, with the
      // other nine types zero-filled by the ledger service.
      const counts: Record<string, number> = {
        Open: 12,
        Transaction: 16,
        Balance: 1,
      };
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData(
          ALL_TYPES.map((type) => ({ type, number: counts[type] ?? 0 })),
        ),
      );

      render(<EntriesCountByType ledgerId="test-id" />);

      expect(screen.getByText("Entries: 29 · Types: 3")).toBeInTheDocument();
      const names = screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0].textContent);
      expect(names).toEqual([
        "Balance",
        "Open",
        "Transaction",
        "Close",
        "Commodity",
        "Custom",
        "Document",
        "Event",
        "Note",
        "Pad",
        "Price",
        "Query",
      ]);
    });

    it("switches from the marker to real percentages when counts arrive", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData([
          { type: "Transaction", number: 0 },
          { type: "Balance", number: 0 },
        ]),
      );

      const { rerender } = render(<EntriesCountByType ledgerId="test-id" />);
      expect(screen.getAllByLabelText("Not applicable")).toHaveLength(2);

      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData([
          { type: "Transaction", number: 3 },
          { type: "Balance", number: 1 },
        ]),
      );
      rerender(<EntriesCountByType ledgerId="test-id" />);

      expect(screen.queryAllByLabelText("Not applicable")).toHaveLength(0);
      expect(screen.getByText("75.0%")).toBeInTheDocument();
      expect(screen.getByText("25.0%")).toBeInTheDocument();
    });
  });

  describe("Card component removal refactoring", () => {
    it("should use div wrapper instead of Card component", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData([{ type: "Transaction", number: 100 }]),
      );

      const { container } = render(<EntriesCountByType ledgerId="test-id" />);

      // Verify NO Card component is present
      const rootDiv = container.querySelector("div > div");
      expect(rootDiv).toBeInTheDocument();
      expect(rootDiv?.getAttribute("data-slot")).not.toBe("card");
    });

    it("uses a level-two heading for the section", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData([{ type: "Transaction", number: 100 }]),
      );

      render(<EntriesCountByType ledgerId="test-id" />);

      const title = screen.getByRole("heading", {
        level: 2,
        name: "Entries Count by Type",
      });
      expect(title.className).toContain("font-semibold");
      expect(title.className).toContain("mb-2");
    });

    it("should use paragraph for description instead of CardDescription", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData([{ type: "Transaction", number: 100 }]),
      );

      render(<EntriesCountByType ledgerId="test-id" />);

      const description = screen.getByText("Entries: 100 · Types: 1");
      expect(description.tagName).toBe("P");
      expect(description.className).toContain("text-sm");
      expect(description.className).toContain("text-muted-foreground");
      expect(description.className).toContain("mb-4");
    });

    it("should not have CardHeader or CardContent wrappers", () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createEntriesMockData([{ type: "Transaction", number: 100 }]),
      );

      const { container } = render(<EntriesCountByType ledgerId="test-id" />);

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

      render(<EntriesCountByType ledgerId="test-id" />);

      expect(
        screen.getByRole("heading", {
          level: 2,
          name: "Entries Count by Type",
        }),
      ).toBeVisible();

      const description = screen.getByText("Loading entry statistics...");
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

      render(<EntriesCountByType ledgerId="test-id" />);

      expect(
        screen.getByRole("heading", { level: 2, name: "Error" }),
      ).toBeVisible();

      const description = screen.getByText("Failed to load entries statistics");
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
        createEntriesMockData([{ type: "Transaction", number: 3 }]),
      );

      const { container } = render(<EntriesCountByType ledgerId="test-id" />);

      const table = screen.getByRole("table", {
        name: "Entries Count by Type",
      });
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

      render(<EntriesCountByType ledgerId="test-id" />);

      expect(
        screen.getByRole("table", { name: "Entries Count by Type" }),
      ).toBeInTheDocument();
    });
  });
});
