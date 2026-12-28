import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ConversionOption } from "@/common/types/chart";
import { TrialBalanceContent } from "../trial-balance-content";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: React.ReactNode }) => children,
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useHydrated: () => true,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerOwner: "demo",
    ledgerName: "books",
    ledgerData: { options: {} },
  }),
}));
vi.mock("@/common/hooks/use-account-report-eligibility", () => ({
  useAccountReportEligibility: () => () => false,
}));

vi.mock("@/common/hooks/use-cookie-storage-state", () => ({
  useCookieStorageState: (_key: string, initial: unknown) => [initial, vi.fn()],
}));

// Heavy ECharts children: this test targets which panel is shown, not the chart.
vi.mock("../../balance-sheet/hierarchy-visualization-card", () => ({
  HierarchyVisualizationCard: ({
    hierarchyTitle,
  }: {
    hierarchyTitle: string;
  }) => <div data-testid="active-chart">{hierarchyTitle}</div>,
}));
const hierarchyListMock = vi.fn<(props: unknown) => void>();
vi.mock("../../balance-sheet/hierarchy-list", async (importOriginal) => {
  const { HierarchyList } =
    await importOriginal<typeof import("../../balance-sheet/hierarchy-list")>();
  return {
    HierarchyList: (props: React.ComponentProps<typeof HierarchyList>) => {
      hierarchyListMock(props);
      return <HierarchyList {...props} />;
    },
  };
});
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

vi.mock("@/common/components/conversion-select", () => ({
  ConversionSelect: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <button
      type="button"
      data-testid="conversion-select"
      onClick={() => onValueChange("units")}
    >
      {`conversion:${value}`}
    </button>
  ),
}));

function hierarchyNode(
  account: string,
  balance: Record<string, string> = { USD: "1.00" },
) {
  return {
    __typename: "SerializableTreeNode" as const,
    account,
    balance,
    balanceChildren: balance,
    children: [],
    hasTxns: true,
    cost: null,
    costChildren: null,
  };
}

const trialBalanceData = {
  assetsHierarchyData: hierarchyNode("Assets"),
  liabilitiesHierarchyData: hierarchyNode("Liabilities"),
  incomeHierarchyData: hierarchyNode("Income"),
  expensesHierarchyData: hierarchyNode("Expenses"),
  equityHierarchyData: hierarchyNode("Equity"),
};

/**
 * The page owns the chart selection so it survives a pending read; this harness
 * owns it too, so the narrow view picker behaves as it does in production.
 */
type TrialBalanceData = React.ComponentProps<
  typeof TrialBalanceContent
>["trialBalanceData"];

function Harness({
  onConversionChange,
  data = trialBalanceData as unknown as TrialBalanceData,
  atCostData,
  conversion = "at_cost",
  invert = false,
}: {
  onConversionChange: (value: ConversionOption) => void;
  /** Override the fixture for a case that needs its own hierarchy. */
  data?: TrialBalanceData;
  atCostData?: TrialBalanceData;
  conversion?: ConversionOption;
  invert?: boolean;
}) {
  const [selectedTab, setSelectedTab] = useState("assets");
  return (
    <TrialBalanceContent
      selectedTab={selectedTab}
      onSelectedTabChange={setSelectedTab}
      trialBalanceData={data}
      atCostData={atCostData}
      primaryCurrency="USD"
      ledgerDisplayName="Demo Books"
      ledgerOwner="demo"
      ledgerNameParam="books"
      conversion={conversion}
      onConversionChange={onConversionChange}
      invertIncomeLiabilitiesEquity={invert}
      showZeroBalance
      showZeroTransactions
      showClosedAccounts={false}
      accountCloseDates={new Map()}
      periodEnd={null}
      collapsePatterns={[]}
    />
  );
}

function renderContent(onConversionChange = vi.fn()) {
  render(<Harness onConversionChange={onConversionChange} />);
  return { onConversionChange };
}

describe("TrialBalanceContent", () => {
  const rootOrder = ["Assets", "Liabilities", "Equity", "Income", "Expenses"];

  it.each(["at_cost", "USD"] as const)(
    "includes the extra root in the table and reconciliation at %s",
    (conversion) => {
      const data = {
        assetsHierarchyData: hierarchyNode("Assets", { USD: "100.00" }),
        liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
        equityHierarchyData: hierarchyNode("Equity", { USD: "-100.00" }),
        incomeHierarchyData: hierarchyNode("Income", { USD: "-3000.00" }),
        expensesHierarchyData: hierarchyNode("Expenses", {}),
        otherHierarchyData: [hierarchyNode("Vermögen", { USD: "3000.00" })],
        valuationAdjustment: {},
        roundingResidual: {},
      } as unknown as TrialBalanceData;
      render(
        <Harness
          data={data}
          atCostData={data}
          conversion={conversion}
          onConversionChange={vi.fn()}
        />,
      );
      const table = screen.getByRole("table", { name: "Trial Balance" });
      expect(
        within(table)
          .getAllByRole("rowheader")
          .map((cell) => cell.textContent),
      ).toEqual([
        ...rootOrder,
        "Vermögen",
        conversion === "at_cost"
          ? "Reconciliation Difference"
          : "Reconciliation Difference (at cost)",
      ]);
      expect(
        within(table).getByRole("row", { name: /Vermögen/ }),
      ).toHaveTextContent(/3,?000\.00/);
      const props = hierarchyListMock.mock.calls.at(-1)?.[0] as {
        summaryRows: Array<{ balance: Record<string, string> }>;
      };
      expect(props.summaryRows).toMatchObject([{ balance: { USD: "0.00" } }]);
    },
  );

  it("lists roots in the account type order before the summary", () => {
    renderContent();
    const table = screen.getByRole("table", { name: "Trial Balance" });
    expect(
      within(table)
        .getAllByRole("rowheader")
        .map((cell) => cell.textContent),
    ).toEqual([...rootOrder, "Reconciliation Difference"]);
  });

  it("lists chart tabs in the account type order", () => {
    renderContent();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(
      rootOrder,
    );
  });

  it.each([false, true])(
    "passes a reconciliation summary row to the hierarchy table (credits inverted=%s, w4/267)",
    (invert) => {
      hierarchyListMock.mockClear();
      render(
        <Harness
          invert={invert}
          onConversionChange={vi.fn()}
          data={
            {
              assetsHierarchyData: hierarchyNode("Assets", { USD: "100" }),
              expensesHierarchyData: hierarchyNode("Expenses", { USD: "100" }),
              equityHierarchyData: hierarchyNode("Equity", { USD: "-50" }),
              liabilitiesHierarchyData: hierarchyNode("Liabilities", {
                USD: "-50",
              }),
              incomeHierarchyData: hierarchyNode("Income", { USD: "-100" }),
            } as unknown as TrialBalanceData
          }
        />,
      );

      const props = hierarchyListMock.mock.calls.at(-1)?.[0] as {
        summaryRows?: Array<{ label: string; balance: Record<string, string> }>;
      };

      expect(props.summaryRows).toHaveLength(1);
      expect(props.summaryRows?.[0]).toMatchObject({
        label: "Reconciliation Difference",
        balance: { USD: "0" },
        bold: true,
      });
    },
  );

  // w1/291: holdings valued at market leave the roots out by their gain; the
  // server's adjustment line carries it, so correct books reconcile to zero.
  it.each([false, true])(
    "shows the valuation adjustment line and nets through it (credits inverted=%s)",
    (invert) => {
      hierarchyListMock.mockClear();
      render(
        <Harness
          invert={invert}
          onConversionChange={vi.fn()}
          data={
            {
              assetsHierarchyData: hierarchyNode("Assets", {
                USD: "1109.0000",
              }),
              expensesHierarchyData: hierarchyNode("Expenses", {}),
              equityHierarchyData: hierarchyNode("Equity", {
                USD: "-1000.00",
              }),
              liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
              incomeHierarchyData: hierarchyNode("Income", {}),
              valuationAdjustment: { USD: "-109.0000" },
            } as unknown as TrialBalanceData
          }
        />,
      );

      const props = hierarchyListMock.mock.calls.at(-1)?.[0] as {
        summaryRows?: Array<Record<string, unknown>>;
      };

      expect(props.summaryRows).toEqual([
        {
          label: "Valuation/translation adjustment",
          balance: { USD: "-109.00" },
          inverted: invert,
        },
        {
          label: "Reconciliation Difference",
          balance: { USD: "0.0000" },
          bold: true,
        },
      ]);
    },
  );

  // w1/305: on a USD-only ledger, two 3.333 USD legs against -6.67 USD leave
  // 0.004 USD the tolerance accepted. The displayed roots already foot.
  it.each([false, true])(
    "omits accepted rounding when the displayed roots foot (credits inverted=%s)",
    (invert) => {
      hierarchyListMock.mockClear();
      render(
        <Harness
          invert={invert}
          onConversionChange={vi.fn()}
          data={
            {
              assetsHierarchyData: hierarchyNode("Assets", { USD: "93.33" }),
              expensesHierarchyData: hierarchyNode("Expenses", {
                USD: "6.666",
              }),
              equityHierarchyData: hierarchyNode("Equity", {
                USD: "-100.00",
              }),
              liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
              incomeHierarchyData: hierarchyNode("Income", {}),
              valuationAdjustment: {},
              roundingResidual: { USD: "0.004" },
            } as unknown as TrialBalanceData
          }
        />,
      );

      const props = hierarchyListMock.mock.calls.at(-1)?.[0] as {
        summaryRows?: Array<Record<string, unknown>>;
      };

      expect(props.summaryRows).toEqual([
        {
          label: "Reconciliation Difference",
          balance: { USD: "0.000" },
          bold: true,
        },
      ]);
    },
  );

  it.each([
    {
      period: "2016-Q1",
      assets: "52036.01839",
      liabilities: "-682.77",
      income: "-31475.56",
      expenses: "22711.09",
      residual: "0.00507",
      shown: null,
    },
    {
      period: "2016",
      assets: "80149.80683",
      liabilities: "-1768.88",
      income: "-129974.58",
      expenses: "94182.42",
      residual: "0.01663",
      shown: "0.01",
    },
  ])(
    "makes the example's printed roots foot at cost in $period",
    ({ assets, liabilities, income, expenses, residual, shown }) => {
      render(
        <Harness
          onConversionChange={vi.fn()}
          data={
            {
              assetsHierarchyData: hierarchyNode("Assets", { USD: assets }),
              liabilitiesHierarchyData: hierarchyNode("Liabilities", {
                USD: liabilities,
              }),
              incomeHierarchyData: hierarchyNode("Income", { USD: income }),
              expensesHierarchyData: hierarchyNode("Expenses", {
                USD: expenses,
              }),
              equityHierarchyData: hierarchyNode("Equity", {
                USD: "-42588.78346",
              }),
              valuationAdjustment: {},
              roundingResidual: { USD: residual },
            } as TrialBalanceData
          }
        />,
      );
      expect(hierarchyListMock.mock.calls.at(-1)?.[0]).toMatchObject({
        summaryRows: [
          ...(shown === null
            ? []
            : [{ label: "Rounding residual", balance: { USD: shown } }]),
          { label: "Reconciliation Difference", balance: { USD: "0.00000" } },
        ],
      });
    },
  );

  it("uses the valuation line in currencies with exact valuation and the rounding line elsewhere", () => {
    const data = {
      assetsHierarchyData: hierarchyNode("Assets", {
        USD: "10.005",
        JPY: "2.51",
        ETH: "0.000000005",
      }),
      equityHierarchyData: hierarchyNode("Equity", { USD: "-5", JPY: "-3.49" }),
      liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
      incomeHierarchyData: hierarchyNode("Income", {}),
      expensesHierarchyData: hierarchyNode("Expenses", {}),
      valuationAdjustment: { USD: "-5.010" },
      roundingResidual: { USD: "0.005", JPY: "0.98", ETH: "-0.000000005" },
    } as TrialBalanceData;
    render(
      <Harness
        conversion="at_value"
        data={data}
        onConversionChange={vi.fn()}
      />,
    );
    const props = hierarchyListMock.mock.calls.at(-1)?.[0] as {
      summaryRows: unknown[];
    };
    expect(props.summaryRows).toEqual([
      {
        label: "Valuation/translation adjustment",
        balance: { USD: "-5.02" },
        inverted: false,
      },
      {
        label: "Rounding residual",
        balance: { USD: "0.01", ETH: "-0.000000005" },
        inverted: false,
      },
    ]);
  });

  it.each([null, {}])(
    "shows no adjustment line when the server derives none (%j)",
    (valuationAdjustment) => {
      hierarchyListMock.mockClear();
      render(
        <Harness
          onConversionChange={vi.fn()}
          data={
            {
              ...trialBalanceData,
              valuationAdjustment,
              roundingResidual: valuationAdjustment,
            } as unknown as TrialBalanceData
          }
        />,
      );

      const props = hierarchyListMock.mock.calls.at(-1)?.[0] as {
        summaryRows?: Array<{ label: string }>;
      };

      expect(props.summaryRows?.map((row) => row.label)).toEqual([
        "Reconciliation Difference",
      ]);
    },
  );

  const costBasis = {
    assetsHierarchyData: hierarchyNode("Assets", { USD: "1000.00" }),
    liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
    incomeHierarchyData: hierarchyNode("Income", {}),
    expensesHierarchyData: hierarchyNode("Expenses", {}),
    equityHierarchyData: hierarchyNode("Equity", { USD: "-1000.00" }),
  } as unknown as TrialBalanceData;

  it.each([null, {}])(
    "keeps a real at-cost difference visible with adjustment %j",
    (valuationAdjustment) => {
      const data = {
        ...costBasis,
        assetsHierarchyData: hierarchyNode("Assets", { USD: "1000.01" }),
        valuationAdjustment,
      } as TrialBalanceData;
      render(<Harness data={data} onConversionChange={vi.fn()} />);
      expect(hierarchyListMock.mock.calls.at(-1)?.[0]).toMatchObject({
        summaryRows: [
          {
            label: "Reconciliation Difference",
            balance: { USD: "0.01" },
            bold: true,
          },
        ],
      });
    },
  );

  it.each([
    { conversion: "at_value", displayedAssets: { USD: "1109.00" } },
    { conversion: "USD", displayedAssets: { USD: "1109.00" } },
    { conversion: "units", displayedAssets: { GLD: "17" } },
  ])(
    "checks at cost while displaying $conversion",
    ({ conversion, displayedAssets }) => {
      render(
        <Harness
          conversion={conversion}
          onConversionChange={vi.fn()}
          atCostData={costBasis}
          data={
            {
              ...costBasis,
              assetsHierarchyData: hierarchyNode("Assets", displayedAssets),
            } as TrialBalanceData
          }
        />,
      );

      expect(hierarchyListMock.mock.calls.at(-1)?.[0]).toMatchObject({
        data: expect.arrayContaining([
          expect.objectContaining({
            account: "Assets",
            balance: displayedAssets,
          }),
        ]),
        summaryRows: [
          {
            label: "Reconciliation Difference (at cost)",
            balance: { USD: "0.00" },
            bold: true,
          },
        ],
      });
    },
  );

  it("preserves an actual at-cost difference under a converted view", () => {
    const atCostData = {
      ...costBasis,
      assetsHierarchyData: hierarchyNode("Assets", { USD: "1000.01" }),
    } as TrialBalanceData;
    render(
      <Harness
        conversion="USD"
        onConversionChange={vi.fn()}
        data={costBasis}
        atCostData={atCostData}
      />,
    );

    expect(hierarchyListMock.mock.calls.at(-1)?.[0]).toMatchObject({
      summaryRows: [
        {
          label: "Reconciliation Difference (at cost)",
          balance: { USD: "0.01" },
          bold: true,
        },
      ],
    });
  });

  it("keeps the valuation line while the at-cost read is unavailable", () => {
    render(
      <Harness
        conversion="at_value"
        onConversionChange={vi.fn()}
        data={
          {
            ...costBasis,
            assetsHierarchyData: hierarchyNode("Assets", { USD: "1109.00" }),
            valuationAdjustment: { USD: "-109.00" },
          } as TrialBalanceData
        }
      />,
    );

    expect(hierarchyListMock.mock.calls.at(-1)?.[0]).toMatchObject({
      summaryRows: [
        {
          label: "Valuation/translation adjustment",
          balance: { USD: "-109.00" },
          inverted: false,
        },
      ],
    });
  });

  it("lets only the card be the Trial Balance landmark (w5/1240)", () => {
    hierarchyListMock.mockClear();
    renderContent();

    const card = screen.getByRole("region", { name: "Trial Balance" });
    // The table shares the card's heading as its name, so its scroll
    // container must not become a second region of that name.
    expect(hierarchyListMock.mock.calls.at(-1)?.[0]).toMatchObject({
      ariaLabelledBy: card.getAttribute("aria-labelledby"),
      withinNamedSection: true,
    });
  });

  it("shows the assets chart by default", () => {
    renderContent();

    expect(screen.getByTestId("active-chart")).toHaveTextContent("Assets");
  });

  it("swaps the displayed chart when the narrow view picker changes", async () => {
    const user = userEvent.setup();
    renderContent();
    const choose = async (name: string) => {
      screen.getByRole("combobox", { name: "View" }).focus();
      await user.keyboard("{Enter}");
      (await screen.findByRole("option", { name })).focus();
      await user.keyboard("{Enter}");
    };

    await choose("Equity");

    // Regression: the Tabs root used to be uncontrolled, so the narrow select
    // moved its own state while the assets panel stayed on screen.
    expect(screen.getByTestId("active-chart")).toHaveTextContent("Equity");

    await choose("Income");

    expect(screen.getByTestId("active-chart")).toHaveTextContent("Income");
  });

  it("offers the conversion selector regardless of viewport width", async () => {
    const user = userEvent.setup();
    const { onConversionChange } = renderContent();

    // Exactly one conversion control, and it is not gated behind a
    // desktop-only wrapper (it used to be inside `hidden lg:flex`).
    const conversionSelects = screen.getAllByTestId("conversion-select");
    expect(conversionSelects).toHaveLength(1);
    expect(conversionSelects[0].parentElement?.className).not.toMatch(
      /\bhidden\b/,
    );

    // The single shared conversion state drives it — no mobile-only duplicate.
    expect(conversionSelects[0]).toHaveTextContent("conversion:at_cost");
    await user.click(conversionSelects[0]);
    expect(onConversionChange).toHaveBeenCalledWith("units");
  });
});
