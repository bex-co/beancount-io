import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DatasetTable } from "../holdings-table";
import { unitsFirstRowsFilter } from "../utils";
import { useQuery } from "@apollo/client/react";
import { QueryShellDocument } from "@/graphql/definitions";
import { Tabs, TabsContent } from "@/common/components/ui/tabs";
import { compileAppCss, parseRules } from "@/test/tailwind";

// Mock Apollo's useQuery
vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

// Mock the navigate hook
const mockNavigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockNavigate,
  Link: ({
    children,
    className,
    onClick,
  }: Pick<React.ComponentProps<"a">, "children" | "className" | "onClick">) => (
    <a href="#account" className={className} onClick={onClick}>
      {children}
    </a>
  ),
}));

// Mock csv-export (the module the table actually imports)
vi.mock("@/common/lib/utils/csv-export", () => ({
  downloadCSV: vi.fn(),
}));

describe("DatasetTable", () => {
  const mockLedgerId = "dGVzdE93bmVyfHRlc3RMZWRnZXI="; // base64 encoded "testOwner|testLedger"
  const mockQuery = "SELECT * FROM holdings";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("loading state", () => {
    it("should render skeletons while loading", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: undefined,
        loading: true,
        error: undefined,
      });

      const { container } = render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      // Check for skeleton elements (they have animate-pulse class)
      const skeletons = container.querySelectorAll('[class*="animate-pulse"]');
      expect(skeletons.length).toBeGreaterThan(0);
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("error state", () => {
    it("should render localized error message when query fails", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: undefined,
        loading: false,
        error: new Error("Network error occurred"),
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(
        screen.getByText("Something went wrong. Please try again."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });

    it("should render default error message for non-Error exceptions", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: undefined,
        loading: false,
        error: { message: "Some error" } as Error, // Not an actual Error instance
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      // Should show the error message
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
  });

  describe("empty state", () => {
    it("should render no results message when queryShell is null", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: { queryShell: null },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(
        screen.getByText(/No query results available/),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });

    it("should render no data message when table has no rows", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }, { name: "balance" }],
              rows: [],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(
        screen.getByText(/No data returned from query/),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("table rendering", () => {
    it("includes the unit separator in the actual holdings cell text", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [
                { name: "units" },
                { name: "book_value" },
                { name: "market_value" },
              ],
              rows: [
                [{ USD: "2754.06" }, { USD: "2754.06" }, { USD: "2754.06" }],
                [{ GLD: "2" }, { USD: "411.56" }, { USD: "613.82" }],
              ],
            },
            text: null,
          },
        },
        loading: false,
      });
      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(
        screen.getAllByRole("cell").map((cell) => cell.textContent),
      ).toEqual([
        "2754.06 USD",
        "2754.06 USD",
        "2754.06 USD",
        "2 GLD",
        "411.56 USD",
        "613.82 USD",
      ]);
    });

    it("should render table with headers and data", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }, { name: "balance" }],
              rows: [
                ["Assets:Bank", "1000.00"],
                ["Liabilities:CreditCard", "-500.00"],
              ],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(
        screen.getByRole("table", { name: "Holdings" }),
      ).toBeInTheDocument();

      // A known alias shows its label; any other reads as words.
      expect(
        screen.getByRole("columnheader", { name: "Account" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("columnheader", { name: "Balance" }),
      ).toBeInTheDocument();

      // Check data
      expect(screen.getByText("Assets:Bank")).toBeInTheDocument();
      expect(screen.getByText("1000.00")).toBeInTheDocument();
      expect(screen.getByText("Liabilities:CreditCard")).toBeInTheDocument();
      expect(screen.getByText("-500.00")).toBeInTheDocument();
    });

    it("wraps an account path while keeping the full link and amount", () => {
      const account =
        "Assets:US:Vanguard:TotalInternationalStockIndexFundAdmiralShares:JointTaxable";
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }, { name: "market_value" }],
              rows: [[account, { EUR: "12392812000.00" }]],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      const link = screen.getByRole("link", { name: account });
      expect(link).toHaveTextContent(account);
      expect(link.querySelectorAll("wbr")).toHaveLength(
        account.split(":").length - 1,
      );
      expect(link.closest("td")).toHaveClass(
        "lg:max-w-72",
        "lg:whitespace-normal",
      );
      // The cell's cap includes its padding, so the name also stops at the cell.
      expect(link).toHaveClass("lg:max-w-[min(100%,18rem)]");
      expect(screen.getByText("12392812000.00").closest("td")).toHaveClass(
        "whitespace-nowrap",
        "text-end",
      );
    });

    // One 18-decimal balance left "Assets:BrokerEur" as "Asset / s: / Broke /
    // rEur": the page body's `overflow-wrap: anywhere` lets a column shrink to
    // a few letters, and `break-word` keeps it as wide as its longest segment.
    // jsdom has no layout; the widths were measured in Chromium.
    it("keeps account names whole between colons beside an 18-decimal amount (w0/062)", async () => {
      const account = "Assets:BrokerEur";
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }, { name: "units" }],
              rows: [
                [account, { EUR: "1500.00" }],
                ["Assets:Eth", { QAETHX: "1.234567890123456789" }],
              ],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      const link = screen.getByRole("link", { name: account });
      const cell = link.closest("td")!;
      const classes = [cell, ...cell.querySelectorAll("*")].flatMap(
        (element) => [...element.classList],
      );
      const rules = parseRules(await compileAppCss(classes));
      const wraps = classes
        .map((name) => rules.get(name) ?? "")
        .filter((rule) => rule.includes("overflow-wrap"));
      expect(wraps).toHaveLength(1);
      expect(wraps[0]).toMatch(
        /@media \(width >= 64rem\)\s*\{\s*overflow-wrap: break-word;/,
      );
      expect(
        screen.getByText("1.234567890123456789").closest("td"),
      ).toHaveClass("whitespace-nowrap");
    });

    it("retains a zero-valued grouped position through the real table (w4/1064)", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "units" }, { name: "cost" }, { name: "value" }],
              rows: [
                [{ QAFREE: "10" }, "0", "0"],
                [{}, "2480.00", ""],
              ],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
          rowsFilter={unitsFirstRowsFilter}
        />,
      );

      expect(screen.getByText(/QAFREE/)).toBeInTheDocument();
      expect(screen.queryByText("2480.00")).not.toBeInTheDocument();
    });

    it("should display row count", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }],
              rows: [["Assets:Bank"], ["Liabilities:CreditCard"]],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(screen.getByText("2 rows")).toBeInTheDocument();
    });

    it("should display singular row text for single row", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }],
              rows: [["Assets:Bank"]],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(screen.getByText("1 row")).toBeInTheDocument();
    });
  });

  describe("text result rendering", () => {
    it("should render text result in pre tag", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "text",
            table: null,
            text: {
              contents: "This is a text result\nWith multiple lines",
            },
          },
        },
        loading: false,
        error: undefined,
      });

      const { container } = render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      // Find the pre element and check its content
      const preElement = container.querySelector("pre");
      expect(preElement).toBeInTheDocument();
      expect(preElement?.textContent).toContain("This is a text result");
      expect(preElement?.textContent).toContain("With multiple lines");
    });
  });

  describe("unknown result type", () => {
    it("should render unknown result type message", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "unknown",
            table: null,
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      // The text is split across elements, so we check for partial matches
      expect(screen.getByText(/Unknown result type/)).toBeInTheDocument();
      expect(screen.getByText(/unknown/)).toBeInTheDocument();
    });
  });

  describe("object cell rendering", () => {
    it("should render object cells with currency formatting", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }, { name: "balance" }],
              rows: [["Assets:Bank", { USD: "1000.50", EUR: "500.25" }]],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      // Check that the object values are rendered
      expect(screen.getByText("1000.50")).toBeInTheDocument();
      expect(screen.getByText("USD")).toBeInTheDocument();
      expect(screen.getByText("500.25")).toBeInTheDocument();
      expect(screen.getByText("EUR")).toBeInTheDocument();
    });

    it("rounds unrealized_profit_pct while keeping units verbatim", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [
                { name: "account" },
                { name: "units" },
                { name: "unrealized_profit_pct" },
              ],
              rows: [
                [
                  "Assets:US:ETrade:GLD",
                  "0.004",
                  "14.423220316680556164744067720",
                ],
              ],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(screen.getByText("0.004")).toBeInTheDocument();
      expect(screen.getByText("14.42")).toBeInTheDocument();
      expect(
        screen.queryByText("14.423220316680556164744067720"),
      ).not.toBeInTheDocument();
    });
  });

  it("shows and exports a tiny nonzero average cost (w4/1007)", async () => {
    const user = userEvent.setup();
    const { downloadCSV } = await import("@/common/lib/utils/csv-export");
    vi.mocked(useQuery).mockReturnValue({
      data: {
        queryShell: {
          resultType: "table",
          table: {
            types: [
              { name: "units" },
              { name: "average_cost" },
              { name: "price" },
            ],
            // 3 USD over 2,000,000,000 QANANO; a 1e-8 threshold; a free lot.
            rows: [
              ["2000000000", "0.00000000150", "0.000000003"],
              ["1000000000", "0.00000001", "0.000000012"],
              ["2", "0", "1"],
            ],
          },
          text: null,
        },
      },
      loading: false,
      error: undefined,
    });

    render(
      <DatasetTable
        query={mockQuery}
        ledgerId={mockLedgerId}
        ariaLabel="Holdings"
      />,
    );

    const cells = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) =>
        Array.from(row.querySelectorAll("td"), (cell) =>
          cell.textContent?.trim(),
        ),
      );
    expect(cells).toEqual([
      ["2000000000", "0.0000000015", "0.000000003"],
      ["1000000000", "0.00000001", "0.000000012"],
      ["2", "0", "1"],
    ]);

    await user.click(screen.getByRole("button", { name: /export .*csv/i }));
    const csv = String(vi.mocked(downloadCSV).mock.calls.at(-1)![0]);
    expect(csv.split("\n").slice(1)).toEqual([
      '"2000000000","0.0000000015","0.000000003",""',
      '"1000000000","0.00000001","0.000000012",""',
      '"2","0","1",""',
    ]);
  });

  describe("account row activation", () => {
    it("preserves native row semantics and activates on a plain row click inside its tab panel", async () => {
      const user = userEvent.setup();
      vi.mocked(useQuery).mockReturnValue({
        data: {
          queryShell: {
            resultType: "table",
            table: {
              types: [{ name: "account" }, { name: "balance" }],
              rows: [["Assets:Bank:Checking", "1000.00"]],
            },
            text: null,
          },
        },
        loading: false,
        error: undefined,
      });

      render(
        <Tabs defaultValue="holdings">
          <TabsContent value="holdings">
            <DatasetTable
              query={mockQuery}
              ledgerId={mockLedgerId}
              ariaLabel="Holdings"
            />
          </TabsContent>
        </Tabs>,
      );

      expect(screen.getByRole("tabpanel")).toHaveAttribute("tabindex", "0");
      const accountLink = screen.getByRole("link", {
        name: "Assets:Bank:Checking",
      });
      const accountRow = accountLink.closest("tr");
      expect(accountRow).not.toHaveAttribute("role");
      expect(accountRow).not.toHaveAttribute("tabindex");
      expect(accountRow?.querySelectorAll("td")).toHaveLength(2);

      fireEvent.click(screen.getByText("1000.00"), { ctrlKey: true });
      fireEvent.click(accountLink, { metaKey: true });
      expect(mockNavigate).not.toHaveBeenCalled();
      await user.click(screen.getByText("1000.00"));
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenLastCalledWith({
        to: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
        params: expect.objectContaining({
          accountName: "Assets:Bank:Checking",
        }),
      });
    });
  });

  describe("query configuration", () => {
    it("should call useQuery with correct document and variables", () => {
      vi.mocked(useQuery).mockReturnValue({
        data: undefined,
        loading: true,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      expect(useQuery).toHaveBeenCalledWith(QueryShellDocument, {
        variables: {
          ledgerId: mockLedgerId,
          query: mockQuery,
        },
        fetchPolicy: "cache-first",
      });
    });
  });

  describe("CSV export availability", () => {
    const tableResult = {
      queryShell: {
        resultType: "table",
        table: {
          types: [{ name: "account" }, { name: "balance" }],
          rows: [["Assets:Bank", "1000.00"]],
        },
        text: null,
      },
    };

    it("offers a named export control regardless of viewport width", async () => {
      const user = userEvent.setup();
      const { downloadCSV } = await import("@/common/lib/utils/csv-export");
      vi.mocked(useQuery).mockReturnValue({
        data: tableResult,
        loading: false,
        error: undefined,
      });

      render(
        <DatasetTable
          query={mockQuery}
          ledgerId={mockLedgerId}
          ariaLabel="Holdings"
        />,
      );

      // The control used to be `hidden sm:flex`, so narrow viewports had no way
      // to download the dataset at all.
      const exportButton = screen.getByRole("button", {
        name: /export .*csv/i,
      });
      expect(exportButton.className).not.toMatch(/(^|\s)hidden(\s|$)/);

      await user.click(exportButton);
      expect(downloadCSV).toHaveBeenCalled();
    });
  });
});
