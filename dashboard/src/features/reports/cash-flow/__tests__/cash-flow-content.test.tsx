import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { describe, expect, it, vi } from "vitest";
import { CashFlowContent } from "../cash-flow-content";
import {
  buildCashFlowStatement,
  collectCashAccounts,
  type CashAccountSnapshot,
  type CashFlowStatement,
} from "../lib/model";
import { joinCashAccountStatus } from "../lib/cash-account-status";
import { accountTree } from "../lib/__tests__/fixtures/account-tree";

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

vi.mock("@/common/providers/ledger-provider", () => ({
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
  it("places the net change after all three activity lists in reading order", () => {
    renderContent();

    const headings = [
      "page.reports.operatingListTitle",
      "page.reports.investingListTitle",
      "page.reports.financingListTitle",
      "page.cashFlow.netChangeInCash",
    ];
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent ?? "")
        .filter((title) => headings.includes(title)),
    ).toEqual(headings);
  });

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
  it("lets the toolbar and its controls wrap within the card", async () => {
    renderContent();

    const conversionGroup =
      screen.getByTestId("conversion-select").parentElement;
    const toolbarRow = conversionGroup?.parentElement;

    // The toolbar lives inside the collapse wrapper's `overflow-hidden`, so a
    // non-wrapping row pushes this group out of view behind a long View label.
    expect(toolbarRow?.className).toMatch(/\bflex-wrap\b/);
    const css = parseRules(
      await compileAppCss([...conversionGroup!.classList]),
    );
    expect(css.get("flex-wrap")).toContain("flex-wrap: wrap");
    expect(css.get("max-w-full")).toContain("max-width: 100%");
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

describe("CashFlowContent cash accounts that end the period empty (w5/1267)", () => {
  // The period: pay into Checking, property tax paid from escrow until it is
  // empty, and the old bank's balance moved to Checking before it closed.
  // Opening cash holds 300.00 in escrow and 200.00 at the old bank.
  const ESCROW = "Assets:Bank:EscrowImpound";
  const OLD = "Assets:Bank:OldChecking";
  const directive = (account: string, closedAt: string | null = null) => ({
    account,
    openedAt: "2020-01-01",
    closedAt,
    entryCount: 3,
  });

  function pipeline(oldBalance?: Record<string, string>) {
    // The balance sheet's closing tree: both emptied accounts are leaves
    // with `balance: {}` and `balanceChildren: {}`.
    const assets = accountTree(
      "Assets",
      new Map([
        ["Assets:Bank:Checking", { USD: "1000.00" }],
        ["Assets:Bank:Savings", { USD: "2000.00" }],
        ...(oldBalance ? [[OLD, oldBalance] as const] : []),
      ]),
      oldBalance ? [ESCROW] : [ESCROW, OLD],
    );
    const closingCashAccounts = collectCashAccounts(assets);
    const statement = buildCashFlowStatement({
      intervals: [
        {
          date: "2025-12-31",
          accountChanges: {
            "Income:Salary": { USD: "-500.00" },
            "Assets:Bank:Checking": { USD: "700.00" },
            "Expenses:PropertyTax": { USD: "300.00" },
            [ESCROW]: { USD: "-300.00" },
            [OLD]: { USD: "-200.00" },
          },
        },
      ],
      closingCashAccounts,
      primaryCurrency: "USD",
    });
    const cashAccountRows = joinCashAccountStatus(closingCashAccounts, [
      directive("Assets:Bank:Checking"),
      directive("Assets:Bank:Savings"),
      directive(ESCROW),
      directive(OLD, "2025-11-12"),
    ]);
    return { closingCashAccounts, statement, cashAccountRows };
  }

  const panel = () =>
    screen
      .getByText("page.cashFlow.cashAccountsTitle")
      .closest<HTMLElement>('[data-slot="card"]')!;
  const netChangeCard = () =>
    screen.getByRole("region", { name: "page.cashFlow.netChangeInCash" });
  const panelRow = (account: string) =>
    within(panel()).queryByText(account)?.closest("div.grid") ?? null;

  it("keeps their snapshots without changing the statement's figures", () => {
    const { closingCashAccounts, statement } = pipeline();
    expect(
      closingCashAccounts.map((snapshot) => [
        snapshot.account,
        snapshot.balance,
      ]),
    ).toEqual([
      ["Assets:Bank:Checking", { USD: "1000.00" }],
      [ESCROW, {}],
      [OLD, {}],
      ["Assets:Bank:Savings", { USD: "2000.00" }],
    ]);
    expect(statement.closing).toEqual({ USD: "3000.00" });
    expect(statement.netChange).toEqual({ USD: "200.00" });
    expect(statement.opening).toEqual({ USD: "2800.00" });
    // Every one of them is a heuristic cash account.
    expect(statement.hasHeuristicCashAccounts).toBe(true);
  });

  it("lists an emptied open account in the panel and the Net change card", () => {
    renderContent(pipeline());

    const escrow = panelRow(ESCROW);
    expect(escrow).not.toBeNull();
    expect(escrow).toHaveTextContent("page.cashFlow.accountOpen");
    // A zero balance, not an empty cell.
    expect(escrow!.lastElementChild).toHaveTextContent(/^-$/);
    expect(within(netChangeCard()).getByText(ESCROW)).toBeInTheDocument();
  });

  it("shows the balance of an account that was open at the end of the period", () => {
    renderContent({
      ...pipeline({ JPY: "10000" }),
      filters: { time: "2025-10", account: "", filter: "" },
    });

    const old = panelRow(OLD);
    expect(old).toHaveTextContent("page.cashFlow.accountOpen");
    expect(old).toHaveTextContent("10,000 JPY");
    expect(within(netChangeCard()).getByText(OLD)).toBeInTheDocument();
  });

  it.each([false, true])(
    "keeps a zero-balance account visible before its close with show-closed-accounts = %s",
    (showClosedAccounts) => {
      renderContent({
        ...pipeline(),
        filters: { time: "2025-11-01 - 2025-11-11", account: "", filter: "" },
        showClosedAccounts,
      });

      const old = panelRow(OLD);
      expect(old).toHaveTextContent("page.cashFlow.accountOpen");
      expect(old!.lastElementChild).toHaveTextContent(/^-$/);
      expect(within(netChangeCard()).getByText(OLD)).toBeInTheDocument();
      expect(
        screen.queryByText("page.cashFlow.showClosedAccounts"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("page.cashFlow.hideClosedAccounts"),
      ).not.toBeInTheDocument();
    },
  );

  it.each(["2025-11-01 - 2025-11-12", "2025-11", "", "year-1"])(
    "hides the closed, emptied account until revealed for time %j",
    (time) => {
      renderContent({
        ...pipeline(),
        filters: { time, account: "", filter: "" },
      });

      expect(panelRow(OLD)).toBeNull();
      expect(within(netChangeCard()).queryByText(OLD)).not.toBeInTheDocument();

      fireEvent.click(screen.getByText("page.cashFlow.showClosedAccounts"));
      expect(panelRow(OLD)).toHaveTextContent("page.cashFlow.accountClosed");
      expect(within(netChangeCard()).getByText(OLD)).toBeInTheDocument();

      fireEvent.click(screen.getByText("page.cashFlow.hideClosedAccounts"));
      expect(panelRow(OLD)).toBeNull();
      expect(within(netChangeCard()).queryByText(OLD)).not.toBeInTheDocument();
    },
  );

  it("shows the closed account from the start under fava's show-closed-accounts", () => {
    renderContent({ ...pipeline(), showClosedAccounts: true });

    expect(panelRow(OLD)).toHaveTextContent("page.cashFlow.accountClosed");
    expect(within(netChangeCard()).getByText(OLD)).toBeInTheDocument();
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
