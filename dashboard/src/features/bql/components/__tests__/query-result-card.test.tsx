import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryResultCard } from "../query-result-card";
import type { QueryShellQuery } from "@/graphql/definitions";
import { tableToCSV } from "../../lib/export-utils";

// Mock child components
vi.mock("../query-result-chart", () => ({
  QueryResultChart: ({ chartConfig }: any) => (
    <div data-testid="chart">Chart: {chartConfig.type}</div>
  ),
}));

vi.mock("../query-result-export", () => ({
  QueryResultExport: ({ queryString }: any) => (
    <button data-testid="export-button">Export {queryString}</button>
  ),
}));

// Mock chart utils
vi.mock("../lib/chart-utils", () => ({
  parseQueryChart: (result: any) => {
    if (result?.types?.length === 2) {
      return { type: "line", option: {} };
    }
    return null;
  },
}));

// Mock translations
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params?.column
        ? `${key}:${params.column}`
        : params?.token
          ? `${key}:${params.token},${params.position}`
          : key,
  }),
}));

// Mock react-window (JSDOM doesn't support layout measurement)
vi.mock("react-window", () => ({
  List: ({
    rowCount,
    rowComponent: RowComponent,
    rowProps,
    style,
    role,
  }: any) => (
    <div data-testid="virtual-list" role={role} style={style}>
      {Array.from({ length: Math.min(rowCount, 10) }, (_, index) => (
        <RowComponent
          key={index}
          index={index}
          style={{ height: 36 }}
          ariaAttributes={{
            "aria-posinset": index + 1,
            "aria-setsize": rowCount,
            role: "listitem",
          }}
          {...rowProps}
        />
      ))}
    </div>
  ),
  // This suite replaces the List too, so it never measures anything; the hook
  // only has to hand back the compact default.
  useListRef: () => ({ current: null }),
  useDynamicRowHeight: ({ defaultRowHeight }: any) => ({
    getAverageRowHeight: () => defaultRowHeight,
  }),
}));

describe("QueryResultCard", () => {
  const mockOnExecute = vi.fn();
  const mockOnDelete = vi.fn();

  const defaultProps = {
    query: "select * from accounts",
    result: null,
    onExecute: mockOnExecute,
    onDelete: mockOnDelete,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should render query text", () => {
    render(<QueryResultCard {...defaultProps} />);

    expect(screen.getByText("select * from accounts")).toBeInTheDocument();
  });

  it("should render delete button", () => {
    render(<QueryResultCard {...defaultProps} />);

    const deleteButton = screen.getByTitle("bql.deleteQuery");
    expect(deleteButton).toBeInTheDocument();
  });

  it("should call onDelete when delete button is clicked", () => {
    render(<QueryResultCard {...defaultProps} />);

    const deleteButton = screen.getByTitle("bql.deleteQuery");
    fireEvent.click(deleteButton);

    expect(mockOnDelete).toHaveBeenCalledWith("select * from accounts");
  });

  it("should render table results", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "account", dtype: "str" },
          { name: "balance", dtype: "Decimal" },
        ],
        rows: [
          ["Assets:Cash", 1000],
          ["Assets:Bank", 5000],
        ],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    expect(screen.getByText("account")).toBeInTheDocument();
    expect(screen.getByText("balance")).toBeInTheDocument();
    expect(screen.getByText("Assets:Cash")).toBeInTheDocument();
    expect(screen.getByText("1000")).toBeInTheDocument();
  });

  it("shows readable precision for derived amounts and exports the exact values", () => {
    const unitCost = "33.33333333333333333333333333";
    const price = "3.333333333333333333333333333";
    const bookCost = "99.99999999999999999999999999";
    const padded = "157211.0000000000000000000000";
    const writtenQuote = "0.12345678";
    const writtenPrecise = "0.1234567891011121314151617182";
    const table = {
      __typename: "QueryResultTable" as const,
      t: null,
      types: [
        ["position", "Position"],
        ["cost_number", "Decimal"],
        ["price", "Amount"],
        ["book", "Inventory"],
        ["written", "Decimal"],
        ["text", "str"],
      ].map(([name, dtype]) => ({
        __typename: "QueryColumn" as const,
        name,
        dtype,
      })),
      rows: [
        [
          `3 QAZWX {${unitCost} USD, 2026-09-04}`,
          unitCost,
          { USD: price, KWD: unitCost },
          { USD: bookCost, ETH: "0.004" },
          writtenQuote,
          unitCost,
        ],
        [null, null, { KWD: 1.2345 }, { CNY: padded }, "2.5e-10", null],
        [null, null, null, null, writtenPrecise, null],
      ],
    };
    render(
      <QueryResultCard
        {...defaultProps}
        result={{
          __typename: "QueryResult",
          resultType: "table",
          table,
          text: null,
        }}
        isInitiallyOpen
      />,
    );

    for (const value of [
      "3 QAZWX {33.33 USD, 2026-09-04}",
      "33.33",
      "3.33 USD",
      "33.3333 KWD",
      "1.2345 KWD",
      "100.00 USD",
      "157211.00 CNY",
      "0.004 ETH",
      writtenQuote,
      writtenPrecise,
      "2.5e-10",
      unitCost,
    ]) {
      expect(screen.getByText(value)).toBeInTheDocument();
    }
    const csv = tableToCSV(table);
    for (const exact of [
      unitCost,
      price,
      bookCost,
      padded,
      writtenQuote,
      writtenPrecise,
    ]) {
      expect(csv).toContain(exact);
    }
  });

  it("should render text results", () => {
    const textResult: QueryShellQuery["queryShell"] = {
      resultType: "text",
      table: null,
      text: {
        contents: "Query executed successfully",
      },
    } as any;

    render(<QueryResultCard {...defaultProps} result={textResult} />);

    // Click to expand
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(screen.getByText("page.bql.queryResult:")).toBeInTheDocument();
    expect(screen.getByText("Query executed successfully")).toBeInTheDocument();
  });

  it("names the unknown column instead of generic bad-input feedback", () => {
    const error = new CombinedGraphQLErrors({
      errors: [
        {
          message:
            "Invalid BQL query: Query execution error: column 'nonexistent_column' not found",
          extensions: { code: "BAD_USER_INPUT" },
        },
      ],
    });

    render(<QueryResultCard {...defaultProps} error={error} />);
    fireEvent.click(document.querySelector("summary")!);

    expect(
      screen.getByText("bql.errors.unknownColumn:nonexistent_column"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("common.errors.badUserInput"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("virtual-list")).not.toBeInTheDocument();
  });

  it.each([
    ["ASCII", "SELECT 'ab' AS label FROM )", 26],
    ["Japanese", "SELECT '日本' AS label FROM )", 30],
  ])(
    "names the current parser's token at its character for %s text (w4/971)",
    (_, query, bytes) => {
      const error = new CombinedGraphQLErrors({
        errors: [
          {
            message: `Invalid BQL query: syntax error at position ${bytes}: found ')' expected one of: identifier`,
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      });

      render(<QueryResultCard {...defaultProps} query={query} error={error} />);
      fireEvent.click(document.querySelector("summary")!);

      expect(
        screen.getByText("bql.errors.syntaxError:),27"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("common.errors.badUserInput"),
      ).not.toBeInTheDocument();
    },
  );

  it("should render localized error message in error state", () => {
    const error = new Error("Query failed");

    render(<QueryResultCard {...defaultProps} error={error} />);

    // Click to expand
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(screen.getByText("common.errors.generic")).toBeInTheDocument();
  });

  it("shows the unexpected token's character position after Japanese text", () => {
    const query = "SELECT '日本' AS x, account WHERE";
    const error = new CombinedGraphQLErrors({
      errors: [
        {
          message:
            "Invalid BQL query: syntax error at position 30: unexpected token 'WHERE'",
          extensions: { code: "BAD_USER_INPUT" },
        },
      ],
    });

    render(
      <QueryResultCard
        {...defaultProps}
        query={query}
        error={error}
        isInitiallyOpen
      />,
    );

    expect(
      screen.getByText("bql.errors.syntaxError:WHERE,27"),
    ).toBeInTheDocument();
  });

  it("should render loading state", () => {
    render(<QueryResultCard {...defaultProps} loading={true} />);

    // Click to expand
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(screen.getByText("bql.executing...")).toBeInTheDocument();
  });

  it("should show export button when table results exist", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [{ name: "account", dtype: "str" }],
        rows: [["Assets:Cash"]],
      },
      text: null,
    } as any;

    render(<QueryResultCard {...defaultProps} result={tableResult} />);

    expect(screen.getByTestId("export-button")).toBeInTheDocument();
  });

  it("should not show export button when no table results", () => {
    const textResult: QueryShellQuery["queryShell"] = {
      resultType: "text",
      table: null,
      text: { contents: "Success" },
    } as any;

    render(<QueryResultCard {...defaultProps} result={textResult} />);

    expect(screen.queryByTestId("export-button")).not.toBeInTheDocument();
  });

  it("should render chart when data is plottable", () => {
    const plottableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "date", dtype: "date" },
          { name: "balance", dtype: "Decimal" },
        ],
        rows: [
          ["2024-01-01", 100],
          ["2024-01-02", 200],
        ],
      },
      text: null,
    } as any;

    render(<QueryResultCard {...defaultProps} result={plottableResult} />);

    // Click to expand
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(screen.getByTestId("chart")).toBeInTheDocument();
    expect(screen.getByText("Chart: line")).toBeInTheDocument();
  });

  it("should call onExecute when expanding without cached result", async () => {
    render(<QueryResultCard {...defaultProps} isInitiallyOpen={false} />);

    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    await waitFor(() => {
      expect(mockOnExecute).toHaveBeenCalledWith("select * from accounts");
    });
  });

  it("should not call onExecute when expanding with cached result", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [{ name: "account", dtype: "str" }],
        rows: [],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={false}
      />,
    );

    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(mockOnExecute).not.toHaveBeenCalled();
  });

  it("should be initially open when isInitiallyOpen is true", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [{ name: "account", dtype: "str" }],
        rows: [["Assets:Cash"]],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    // Content should be visible without clicking
    expect(screen.getByText("account")).toBeInTheDocument();
    expect(screen.getByText("Assets:Cash")).toBeInTheDocument();
  });

  it("should handle empty table results", () => {
    const emptyResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [{ name: "account", dtype: "str" }],
        rows: [],
      },
      text: null,
    } as any;

    render(<QueryResultCard {...defaultProps} result={emptyResult} />);

    // Click to expand
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(
      screen.getByText("page.bql.noDataReturnedFromQuery"),
    ).toBeInTheDocument();
  });

  it("should render unknown result type message", () => {
    const unknownResult = {
      resultType: "unknown",
      table: null,
      text: null,
    } as any;

    render(<QueryResultCard {...defaultProps} result={unknownResult} />);

    // Click to expand
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(screen.getByText(/page.bql.unknownResultType/)).toBeInTheDocument();
    expect(screen.getByText(/unknown/)).toBeInTheDocument();
  });

  it("should render all table results using virtualized list", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "account", dtype: "str" },
          { name: "balance", dtype: "Decimal" },
        ],
        rows: [
          ["Assets:Cash", 1000],
          ["Assets:Bank", 5000],
        ],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    expect(screen.getByTestId("virtual-list")).toBeInTheDocument();
    expect(screen.getByText("bql.rowCount")).toBeInTheDocument();
    expect(screen.getByText("Assets:Cash")).toBeInTheDocument();
    expect(screen.getByText("Assets:Bank")).toBeInTheDocument();
  });

  it("exposes table semantics with header and body row indexes", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "date", dtype: "date" },
          { name: "account", dtype: "str" },
          { name: "number", dtype: "Decimal" },
          { name: "currency", dtype: "str" },
        ],
        rows: [
          ["2015-01-01", "Assets:Cash", 100, "USD"],
          ["2015-01-02", "Expenses:Food", 20, "USD"],
        ],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    const table = screen.getByRole("table", { name: "page.bql.queryResult" });
    expect(table).toHaveAttribute("aria-rowcount", "3");
    expect(screen.getAllByRole("columnheader")).toHaveLength(4);
    expect(screen.getByTestId("virtual-list")).toHaveAttribute(
      "role",
      "rowgroup",
    );

    const rows = screen.getAllByRole("row");
    expect(rows[0]).toHaveAttribute("aria-rowindex", "1");
    expect(rows[1]).toHaveAttribute("aria-rowindex", "2");
    expect(rows[2]).toHaveAttribute("aria-rowindex", "3");
    expect(within(rows[1]).getAllByRole("cell")).toHaveLength(4);
  });

  it("gives the scroll content a shared min width from column count", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: Array.from({ length: 6 }, (_, i) => ({
          name: `col${i}`,
          dtype: "str",
        })),
        rows: [["a", "b", "c", "d", "e", "f"]],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    const table = screen.getByRole("table", { name: "page.bql.queryResult" });
    expect(table).toHaveStyle({ minWidth: "720px" });
    expect(screen.getByTestId("virtual-list").style.overflowX).toBe("hidden");
  });

  it("renders Inventory cells as amounts and empty {} as blank", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "account", dtype: "str" },
          { name: "total", dtype: "Inventory" },
        ],
        rows: [
          ["Assets:US:BofA:Checking", { USD: "-3623.17" }],
          ["Assets:US:ETrade:Cash", { USD: "469.61" }],
          ["Assets:US:ETrade:GLD", {}],
          ["Assets:US:ETrade:ITOT", { ITOT: "9" }],
        ],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    expect(screen.getByText("-3623.17 USD")).toBeInTheDocument();
    expect(screen.getByText("469.61 USD")).toBeInTheDocument();
    expect(screen.getByText("9 ITOT")).toBeInTheDocument();
    expect(screen.queryByText("{}")).not.toBeInTheDocument();
    expect(screen.queryByText('{"USD":"-3623.17"}')).not.toBeInTheDocument();
  });

  it("renders Amount dtype cells as amounts", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "account", dtype: "str" },
          { name: "book_value", dtype: "Amount" },
          { name: "qty", dtype: "Amount" },
        ],
        rows: [
          ["Assets:US:ETrade:GLD", { USD: "3490.52" }, { USD: "3490.52" }],
        ],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    expect(screen.getAllByText("3490.52 USD")).toHaveLength(2);
  });

  it("uses the same currency order in every inventory row and its CSV", () => {
    const table = {
      __typename: "QueryResultTable",
      t: "table",
      types: [
        { __typename: "QueryColumn", name: "y", dtype: "int" },
        { __typename: "QueryColumn", name: "p", dtype: "Inventory" },
      ],
      rows: [
        [2015, { USD: "-134381.10", VACHR: "-135", IRAUSD: "-18000" }],
        [2016, { IRAUSD: "-18000", USD: "-129974.58", VACHR: "-130" }],
        [2017, { IRAUSD: "-18500", USD: "-93588.90", VACHR: "-90" }],
      ],
    } satisfies NonNullable<
      NonNullable<QueryShellQuery["queryShell"]>["table"]
    >;
    const tableResult: QueryShellQuery["queryShell"] = {
      __typename: "QueryResult",
      resultType: "table",
      table,
      text: null,
    };

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    const amounts = [
      ["-18000 IRAUSD", "-134381.10 USD", "-135 VACHR"],
      ["-18000 IRAUSD", "-129974.58 USD", "-130 VACHR"],
      ["-18500 IRAUSD", "-93588.90 USD", "-90 VACHR"],
    ];
    const rows = screen.getAllByRole("row").slice(1);
    expect(
      rows.map((row) =>
        [...within(row).getAllByRole("cell")[1].querySelectorAll("bdi")].map(
          (amount) => amount.textContent,
        ),
      ),
    ).toEqual(amounts);
    expect(tableToCSV(table)).toBe(
      [
        "y,p",
        ...amounts.map(
          (row, index) => `${2015 + index},"'${row.join("\r\n")}"`,
        ),
      ].join("\n"),
    );
  });

  it("keeps unrecognized object cells as JSON (not inventory-shaped Position)", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [{ name: "position", dtype: "Position" }],
        rows: [[{ number: 100, currency: "USD" }]],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    expect(
      screen.getByText('{"number":100,"currency":"USD"}'),
    ).toBeInTheDocument();
  });

  it("leaves Position display strings and Decimal scalars unchanged", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "units", dtype: "Position" },
          { name: "number", dtype: "Decimal" },
        ],
        rows: [["3490.52 USD", "3490.52"]],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    expect(screen.getByText("3490.52 USD")).toBeInTheDocument();
    expect(screen.getByText("3490.52")).toBeInTheDocument();
  });

  it("should render null cells as empty strings", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [
          { name: "account", dtype: "str" },
          { name: "notes", dtype: "str" },
        ],
        rows: [["Assets:Cash", null]],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    expect(screen.getByText("Assets:Cash")).toBeInTheDocument();
    // Null cell should render as empty string (not "null")
    const virtualList = screen.getByTestId("virtual-list");
    const cells = virtualList.querySelectorAll('[role="cell"]');
    const nullCell = Array.from(cells).find((cell) => cell.textContent === "");
    expect(nullCell).toBeTruthy();
  });

  it("should render localized error message for non-Error error", () => {
    // Pass a string error (not an Error instance)
    render(
      <QueryResultCard
        {...defaultProps}
        error={"something went wrong" as any}
      />,
    );

    // Click to expand
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    // Non-Error values still resolve to the localized generic message
    expect(screen.getByText("common.errors.generic")).toBeInTheDocument();
  });

  it("should not call onExecute when collapsing", () => {
    const tableResult: QueryShellQuery["queryShell"] = {
      resultType: "table",
      table: {
        types: [{ name: "account", dtype: "str" }],
        rows: [["Assets:Cash"]],
      },
      text: null,
    } as any;

    render(
      <QueryResultCard
        {...defaultProps}
        result={tableResult}
        isInitiallyOpen={true}
      />,
    );

    // Close the details
    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(mockOnExecute).not.toHaveBeenCalled();
  });

  it("should not call onExecute when expanding while loading", () => {
    render(
      <QueryResultCard
        {...defaultProps}
        loading={true}
        isInitiallyOpen={false}
      />,
    );

    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(mockOnExecute).not.toHaveBeenCalled();
  });

  it("should not call onExecute when expanding with error", () => {
    const error = new Error("Previous error");

    render(
      <QueryResultCard
        {...defaultProps}
        error={error}
        isInitiallyOpen={false}
      />,
    );

    const summary = document.querySelector("summary");
    fireEvent.click(summary!);

    expect(mockOnExecute).not.toHaveBeenCalled();
  });
});
