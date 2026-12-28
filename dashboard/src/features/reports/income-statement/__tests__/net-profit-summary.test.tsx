import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  GetLedgerIncomeStatementQuery,
  SerializableTreeNode,
} from "@/graphql/definitions";
import { IncomeStatementContent } from "../income-statement-content";

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({ data: { getLedgerAccounts: ["Income:Salary"] } }),
}));

vi.mock("../../export/statement-export-menu", () => ({
  StatementExportMenu: () => <button>statement-export-menu</button>,
}));
vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  ClientOnly: ({ children }: { children: React.ReactNode }) => children,
  Link: ({
    to,
    params,
    children,
    ...props
  }: React.ComponentProps<"a"> & {
    to: string;
    params: Record<string, string>;
  }) => (
    <a
      href={Object.entries(params).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
      {...props}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, values?: { accounts?: string }) => {
      if (key === "common.netProfit") return "Net Profit";
      if (key === "common.income") return "Income";
      if (key === "common.expenses") return "Expenses";
      if (key === "page.reports.incomeListTitle") return "Income List";
      if (key === "page.reports.expensesListTitle") return "Expenses List";
      if (key === "common.noDataFound") return "No data found.";
      if (values?.accounts) return `${key} ${values.accounts}`;
      return key;
    },
    i18n: { language: "en" },
  }),
}));
vi.mock("@/common/hooks/use-cookie-storage-state", () => ({
  useCookieStorageState: () => [false, vi.fn()],
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerOwner: "open_ledger", ledgerName: "example" }),
}));
vi.mock("@/common/hooks/use-format-number", () => ({
  useFormatNumber: () => (v: number) => String(v),
}));
vi.mock("@/common/components/page-header", () => ({
  PageHeader: () => <div>page-header</div>,
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

vi.mock("@/common/components/ui/tabs", () => ({
  Tabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/common/components/responsive-tab-trigger-list", () => ({
  ResponsiveTabTriggerList: () => null,
}));
vi.mock("@/common/components/interval-select", () => ({
  IntervalSelect: () => null,
}));
vi.mock("@/common/components/conversion-select", () => ({
  ConversionSelect: () => null,
}));
vi.mock("../../balance-sheet/line-chart", () => ({ LineChart: () => null }));
vi.mock("../../balance-sheet/hierarchy-visualization-card", () => ({
  HierarchyVisualizationCard: () => null,
}));
// The charts only report the props they were given.
const { chartProps } = vi.hoisted(() => ({ chartProps: vi.fn() }));
vi.mock("../date-balance-chart", () => ({
  DateBalanceChart: (props: unknown) => {
    chartProps(props);
    return null;
  },
}));
vi.mock("../chart-mode-select", () => ({
  ChartModeSelect: () => null,
}));

function node(
  account: string,
  amount: string,
  children: SerializableTreeNode[] = [],
): SerializableTreeNode {
  return {
    __typename: "SerializableTreeNode",
    account,
    balance: { USD: amount },
    balanceChildren: { USD: amount },
    children: children as unknown as Array<Record<string, unknown>>,
    cost: null,
    costChildren: null,
    hasTxns: true,
  };
}

const sharedProps = {
  // The page owns these, so the component is always controlled in production.
  selectedTab: "netProfit",
  onSelectedTabChange: () => {},
  chartMode: "stacked" as const,
  onChartModeChange: () => {},
  unitSelections: {},
  onUnitSelectionChange: () => {},
  primaryCurrency: "USD",
  reportingEntityName: "Example",
  reportingEntitySource: "ledger_title" as const,
  ledgerDisplayName: "example",
  ledgerOwner: "open_ledger",
  ledgerNameParam: "example",
  conversion: "at_cost" as const,
  timeInterval: "monthly" as const,
  invertIncomeLiabilitiesEquity: false,
  showZeroBalance: true,
  showZeroTransactions: true,
  showClosedAccounts: true,
  accountCloseDates: new Map<string, string | null>(),
  periodEnd: null,
  collapsePatterns: [] as string[],
  filters: { time: "", account: "", filter: "" },
  fiscalYearEnd: { month: 12, day: 31 },
  onConversionChange: vi.fn(),
  onTimeIntervalChange: vi.fn(),
};

describe("Income Statement Net Profit summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("names accounts outside the ledger roots in the statement notice", () => {
    const data = {
      incomeHierarchyData: node("Income", "-1000"),
      expensesHierarchyData: node("Expenses", "400"),
      incomeData: [],
      expensesData: [],
      netProfitData: [],
      unrootedAccounts: ["Vermögen:Bank:Girokonto"],
    } as unknown as GetLedgerIncomeStatementQuery["getLedgerIncomeStatement"];
    render(
      <IncomeStatementContent {...sharedProps} incomeStatementData={data} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Vermögen:Bank:Girokonto",
    );
  });

  it("renders Net Profit after the detail lists, with real account links intact", () => {
    const data = {
      incomeHierarchyData: node("Income", "-1000", [
        node("Income:US:Hoogle:Salary", "-1000"),
      ]),
      expensesHierarchyData: node("Expenses", "400"),
      incomeData: [],
      expensesData: [],
      netProfitData: [
        {
          __typename: "DateAndBalance",
          date: "2017-09-30",
          balance: { USD: "-600" },
        },
      ],
    } as unknown as GetLedgerIncomeStatementQuery["getLedgerIncomeStatement"];

    render(
      <IncomeStatementContent {...sharedProps} incomeStatementData={data} />,
    );

    const headings = ["Income List", "Expenses List", "Net Profit"];
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent ?? "")
        .filter((title) => headings.includes(title)),
    ).toEqual(headings);
    expect(
      screen.queryByRole("link", { name: "Net Profit" }),
    ).not.toBeInTheDocument();

    const income = screen.getByRole("link", { name: "Income" });
    expect(income).toHaveAttribute(
      "href",
      "/ledger/open_ledger/example/account/Income",
    );

    expect(screen.getByText("-600")).toBeInTheDocument();
  });
});

describe("Income Statement chart units (w4/1025)", () => {
  it("gives each chart its own units and reports its changes", () => {
    chartProps.mockClear();
    const onUnitSelectionChange = vi.fn();
    const unitSelections = {
      netProfit: { USD: true, VACHR: false },
      income: { USD: false, VACHR: true },
      expenses: { USD: true, VACHR: true },
    };
    const data = {
      incomeHierarchyData: node("Income", "-1000"),
      expensesHierarchyData: node("Expenses", "400"),
      incomeData: [],
      expensesData: [],
      netProfitData: [],
    } as unknown as GetLedgerIncomeStatementQuery["getLedgerIncomeStatement"];
    render(
      <IncomeStatementContent
        {...sharedProps}
        incomeStatementData={data}
        unitSelections={unitSelections}
        onUnitSelectionChange={onUnitSelectionChange}
      />,
    );

    // Each chart is labelled by its view's heading.
    const byView = new Map(
      chartProps.mock.calls.map(([props]) => [
        String(props.labelledBy).split("-").at(-1),
        props,
      ]),
    );
    for (const [view, selected] of Object.entries(unitSelections)) {
      const props = byView.get(view);
      expect(props.legendSelection).toEqual(selected);
      props.onLegendSelectionChange({ USD: false, VACHR: false });
      expect(onUnitSelectionChange).toHaveBeenLastCalledWith(view, {
        USD: false,
        VACHR: false,
      });
    }
  });
});
