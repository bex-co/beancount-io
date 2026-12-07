import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { CashFlowContent } from "../cash-flow-content";
import type { CashAccountSnapshot, CashFlowStatement } from "../lib/model";

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    data: {
      getLedgerAccounts: [
        "Assets:Bank:Checking",
        "Assets:Invest:Brokerage",
        "Expenses:Rent",
        "Income:Salary",
      ],
    },
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  ClientOnly: ({ children }: { children: React.ReactNode }) => children,
  Link: ({
    to,
    params,
    children,
    activeOptions: _activeOptions,
    ...props
  }: React.ComponentProps<"a"> & {
    to: string;
    params?: Record<string, string>;
    activeOptions?: unknown;
  }) => (
    <a
      href={Object.entries(params ?? {}).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
      {...props}
    >
      {children}
    </a>
  ),
}));

vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
}));

vi.mock("@/common/hooks/use-format-number", () => ({
  useFormatNumber: () => (value: number) => String(value),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en", dir: () => "ltr" },
  }),
}));

vi.mock("@/common/hooks/use-cookie-storage-state", () => ({
  useCookieStorageState: (_key: string, initial: unknown) => [initial, vi.fn()],
}));

// Heavy children: the charts only report the props they were given.
const { chartProps } = vi.hoisted(() => ({ chartProps: vi.fn() }));
vi.mock("../cash-flow-charts", () => ({
  NetCashFlowChart: (props: unknown) => {
    chartProps("netCashFlow", props);
    return null;
  },
  ActivityBreakdownChart: (props: unknown) => {
    chartProps("byActivity", props);
    return null;
  },
}));
vi.mock("../export/statement-export-menu", () => ({
  StatementExportMenu: () => null,
}));

vi.mock("@/common/components/conversion-select", () => ({
  ConversionSelect: () => <div data-testid="conversion-select" />,
}));
vi.mock("@/common/components/interval-select", () => ({
  IntervalSelect: () => null,
}));
vi.mock("@/common/components/responsive-tab-trigger-list", () => ({
  ResponsiveTabTriggerList: () => null,
}));

const statement: CashFlowStatement = {
  rows: [
    {
      accountPath: "Income:Salary",
      label: "Salary",
      activity: "operating",
      roleSource: "declared",
      amounts: { USD: "5000.00" },
    },
    {
      accountPath: "Expenses:Rent",
      label: "Rent",
      activity: "operating",
      roleSource: "heuristic",
      amounts: { USD: "-1500.00" },
    },
    {
      accountPath: "Assets:Invest:Brokerage",
      label: "Brokerage",
      activity: "investing",
      roleSource: "heuristic",
      amounts: { USD: "-1000.00" },
    },
  ],
  totals: {
    operating: { USD: "3500.00" },
    investing: { USD: "-1000.00" },
    financing: {},
  },
  rounding: {},
  netChange: { USD: "2500.00" },
  opening: { USD: "1000.00" },
  closing: { USD: "3500.00" },
  intervals: [],
  invalidRoleValues: [],
  hasHeuristicCashAccounts: true,
};

const closingCashAccounts: CashAccountSnapshot[] = [
  {
    account: "Assets:Bank:Checking",
    balance: { USD: "3500.00" },
    roleSource: "heuristic",
  },
];

function renderContent(
  overrides: Partial<ComponentProps<typeof CashFlowContent>> = {},
) {
  return render(
    <CashFlowContent
      selectedTab="netCashFlow"
      onSelectedTabChange={() => {}}
      unitSelections={{}}
      onUnitSelectionChange={() => {}}
      statement={statement}
      closingCashAccounts={closingCashAccounts}
      cashAccountRows={[]}
      primaryCurrency="USD"
      reportingEntityName="Acme, Inc."
      reportingEntitySource="ledger_title"
      ledgerDisplayName="Acme Books"
      ledgerOwner="demo"
      ledgerNameParam="books"
      showClosedAccounts={false}
      conversion="at_cost"
      onConversionChange={() => {}}
      timeInterval="monthly"
      onTimeIntervalChange={() => {}}
      filters={{ time: "", account: "", filter: "" }}
      fiscalYearEnd={{ month: 12, day: 31 }}
      collapsePatterns={[]}
      {...overrides}
    />,
  );
}

describe("CashFlowContent declared/inferred indicators", () => {
  it("marks declared rows and leaves heuristic rows unmarked", () => {
    renderContent();

    // Exactly one declared row (Salary) carries the marker.
    const badges = screen.getAllByText("page.cashFlow.declaredRoleBadge");
    expect(badges).toHaveLength(1);

    // The marker sits in the declared row's header, after its account link.
    const salaryLink = screen.getByRole("link", { name: "Income:Salary" });
    expect(salaryLink.closest("th")).toContainElement(badges[0]);

    // Heuristic rows render no marker.
    const rentLink = screen.getByRole("link", { name: "Expenses:Rent" });
    expect(
      rentLink
        .closest("th")
        ?.querySelector('[title="page.cashFlow.declaredRoleTooltip"]'),
    ).toBeNull();
  });
});

describe("CashFlowContent chart toolbar", () => {
  it("lets the toolbar stack so the conversion group is not clipped when narrow", () => {
    renderContent();

    const conversionGroup =
      screen.getByTestId("conversion-select").parentElement;
    const toolbarRow = conversionGroup?.parentElement;

    // The toolbar lives inside the collapse wrapper's `overflow-hidden`, so a
    // non-wrapping row pushes this group out of view behind a long View label.
    expect(toolbarRow?.className).toMatch(/\bflex-wrap\b/);
    // The control group itself must stay unshrunk — wrapping is what gives room.
    expect(conversionGroup?.className).toMatch(/\bshrink-0\b/);
  });
});

describe("CashFlowContent statement tables", () => {
  const summaryLabels = [
    "reports.export.netCashOperating",
    "reports.export.netCashInvesting",
    "reports.export.netCashFinancing",
    "reports.export.netChangeInCash",
    "reports.export.openingCash",
    "reports.export.closingCash",
  ];

  it("links only real accounts — no synthetic section or bottom-line nodes", () => {
    renderContent();

    const accountHrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href") ?? "")
      .filter((href) => href.includes("/account/"))
      .sort();
    // Assets:Invest is the real parent account rolled up from its leaf row.
    expect(accountHrefs).toEqual([
      "/ledger/demo/books/account/Assets:Bank:Checking",
      "/ledger/demo/books/account/Assets:Invest",
      "/ledger/demo/books/account/Assets:Invest:Brokerage",
      "/ledger/demo/books/account/Expenses:Rent",
      "/ledger/demo/books/account/Income:Salary",
    ]);

    // Section titles and the bottom-line trio never become account links.
    summaryLabels.forEach((label) => {
      expect(
        screen.queryByRole("link", { name: label }),
      ).not.toBeInTheDocument();
    });
  });

  it("renders section totals and the bottom line as plain rows below the accounts", () => {
    const { container } = renderContent();
    const text = container.textContent ?? "";

    // "Net cash from … activities" sits below its detail rows.
    expect(text.indexOf("reports.export.netCashOperating")).toBeGreaterThan(
      Math.max(text.indexOf("Income:Salary"), text.indexOf("Expenses:Rent")),
    );
    expect(text.indexOf("reports.export.netCashInvesting")).toBeGreaterThan(
      text.indexOf("Assets:Invest:Brokerage"),
    );

    // Bottom line: cash accounts (closing balances) → period end (their total)
    // → period start → net change.
    const checkingAt = text.indexOf("Assets:Bank:Checking");
    const closingAt = text.indexOf("reports.export.closingCash");
    const openingAt = text.indexOf("reports.export.openingCash");
    const netChangeAt = text.indexOf("reports.export.netChangeInCash");
    expect(checkingAt).toBeGreaterThan(-1);
    expect(closingAt).toBeGreaterThan(checkingAt);
    expect(openingAt).toBeGreaterThan(closingAt);
    expect(netChangeAt).toBeGreaterThan(openingAt);
    // No residual, no rounding line and no word of it.
    expect(text).not.toContain("reports.export.roundingResidual");
    expect(text).toContain("page.cashFlow.netChangeDescription");
  });

  it("shows the rounding residual the activity totals leave of the net change (w5/1258)", () => {
    const { container } = renderContent({
      statement: {
        ...statement,
        rounding: { USD: "-0.02" },
        netChange: { USD: "2499.98" },
        opening: { USD: "1000.02" },
      },
    });
    const text = container.textContent ?? "";
    const netChangeAt = text.indexOf("reports.export.netChangeInCash");
    const roundingAt = text.indexOf("reports.export.roundingResidual");
    expect(roundingAt).toBeGreaterThan(netChangeAt);
    // The card's row; the printable statement repeats it in its own summary.
    const row = screen
      .getAllByText("reports.export.roundingResidual")[0]
      .closest("tr")!;
    expect(row.textContent).toContain("-0.02");
    // The card says what the line is.
    expect(text).toContain("page.cashFlow.netChangeWithRoundingDescription");
    expect(text).not.toContain("page.cashFlow.netChangeDescription");
  });
});

describe("CashFlowContent chart units (w4/1024)", () => {
  // Each chart's legend choice is held by the page, keyed by its view, so a
  // pending read that replaces this component does not discard it.
  const unitSelections = {
    netCashFlow: { USD: false, VACHR: true },
    byActivity: { USD: true, VACHR: true },
  };

  it.each(["netCashFlow", "byActivity"])(
    "gives the %s chart its own units and reports its changes",
    (view) => {
      chartProps.mockClear();
      const onUnitSelectionChange = vi.fn();
      renderContent({
        selectedTab: view,
        unitSelections,
        onUnitSelectionChange,
      });

      const [shownView, props] = chartProps.mock.calls.at(-1)!;
      expect(shownView).toBe(view);
      expect(props.legendSelection).toEqual(
        unitSelections[view as keyof typeof unitSelections],
      );

      props.onLegendSelectionChange({ USD: false, VACHR: false });
      expect(onUnitSelectionChange).toHaveBeenCalledWith(view, {
        USD: false,
        VACHR: false,
      });
    },
  );
});
