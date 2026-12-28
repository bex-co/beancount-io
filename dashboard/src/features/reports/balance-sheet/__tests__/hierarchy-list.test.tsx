import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HierarchyList } from "../hierarchy-list";
import { HierarchyListCard } from "../hierarchy-list-card";
import { StatementBranchChoices } from "@/features/reports/components/statement-branch-choices";
import type { SerializableTreeNode } from "@/graphql/definitions";
import { copiedPlainText } from "@/test/plain-text-copy";
import { compileAppCss, edgeFadeSides, parseRules } from "@/test/tailwind";

const accountNames = [
  "Assets:US:Checking",
  "Assets:Bank:Checking",
  "Assets:ایران:پس‌انداز",
  "Equity:Opening-Balances",
  "Expenses:Rent",
];

const location = vi.hoisted(() => ({
  pathname: "/ledger/alice/book/cash-flow",
  state: { __TSR_index: 1, __TSR_key: "original" },
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({ data: { getLedgerAccounts: accountNames } }),
}));

// Mock the ledger context hook
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerOwner: "alice", ledgerName: "book" }),
}));

vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  useLocation: () => location,
  useNavigate: () => vi.fn(),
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

vi.mock("@/common/hooks/use-format-number", () => ({
  useFormatNumber: () => (value: number | string) =>
    Number(value).toLocaleString("en-US"),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, string | number>) => {
      if (key === "common.noDataFound") return "No data found.";
      if (key === "common.moreCount") return `+${params?.count} more`;
      // The English catalog's wording, so name queries mean something.
      if (key === "common.otherBalancesLabel")
        return `All amounts for ${params?.account}`;
      if (key === "common.showLess") return "Show less";
      return key;
    },
  }),
}));

describe("HierarchyList", () => {
  // Helper function to create test nodes
  const createNode = (
    overrides: Partial<SerializableTreeNode>,
  ): SerializableTreeNode => ({
    __typename: "SerializableTreeNode",
    account: "TestAccount",
    balance: {},
    balanceChildren: {},
    cost: null,
    costChildren: null,
    children: [],
    hasTxns: false,
    ...overrides,
  });

  // Type-safe helper to convert SerializableTreeNode to children array format
  const toChild = (node: SerializableTreeNode): Record<string, unknown> =>
    node as unknown as Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("links opened accounts and their ancestors and keeps generated rows readable", () => {
    render(
      <HierarchyList
        data={[
          createNode({ account: "Assets:Bank" }),
          createNode({ account: "Equity:Opening-Balances" }),
          createNode({
            account: "Equity:Earnings:Current",
            balanceChildren: { USD: 50 },
          }),
        ]}
      />,
    );
    const generated = screen.getByRole("rowheader", {
      name: "Equity:Earnings:Current",
    });
    expect(within(generated).queryByRole("link")).toBeNull();
    expect(within(generated.closest("tr")!).getByText("50")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Equity:Opening-Balances" }),
    ).toHaveAttribute(
      "href",
      "/ledger/alice/book/account/Equity:Opening-Balances",
    );
    expect(screen.getByRole("link", { name: "Assets:Bank" })).toHaveAttribute(
      "href",
      "/ledger/alice/book/account/Assets:Bank",
    );
  });

  it("distinguishes repeated account labels in row headers and links", () => {
    const parents = ["Assets:US", "Assets:Bank"];
    render(
      <HierarchyList
        data={[
          createNode({
            account: "Assets",
            children: parents.map((account) =>
              toChild(
                createNode({
                  account,
                  children: [
                    toChild(
                      createNode({
                        account: `${account}:Checking`,
                        balanceChildren: { USD: 50 },
                      }),
                    ),
                  ],
                }),
              ),
            ),
          }),
        ]}
      />,
    );

    for (const account of parents) {
      const parent = screen.getByRole("rowheader", { name: account });
      expect(within(parent).getByRole("link", { name: account })).toBeVisible();
      expect(within(parent).getByRole("button")).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      const fullName = `${account}:Checking`;
      const header = screen.getByRole("rowheader", { name: fullName });
      const link = within(header).getByRole("link", { name: fullName });
      expect(link).toHaveTextContent(/^Checking$/);
      expect(copiedPlainText(header.closest("tr")!)).toBe("Checking\t50\t-");
    }
  });

  it("names linked and plain-text rows by their complete paths in RTL", () => {
    const parent = "Assets:ایران";
    const linked = `${parent}:پس‌انداز`;
    const plain = `${parent}:دریافتنی`;
    render(
      <div dir="rtl" lang="fa">
        <HierarchyList
          data={[
            createNode({
              account: parent,
              children: [
                toChild(
                  createNode({ account: linked, balanceChildren: { USD: 10 } }),
                ),
                toChild(
                  createNode({ account: plain, balanceChildren: { USD: 20 } }),
                ),
              ],
            }),
          ]}
        />
      </div>,
    );

    const linkedHeader = screen.getByRole("rowheader", { name: linked });
    expect(
      within(linkedHeader).getByRole("link", { name: linked }),
    ).toHaveTextContent(/^پس‌انداز$/);
    expect(copiedPlainText(linkedHeader.closest("tr")!)).toBe(
      "پس‌انداز\t10\t-",
    );
    const plainHeader = screen.getByRole("rowheader", { name: plain });
    expect(within(plainHeader).queryByRole("link")).toBeNull();
    expect(plainHeader).toHaveTextContent(/^دریافتنی$/);
    expect(copiedPlainText(plainHeader.closest("tr")!)).toBe("دریافتنی\t20\t-");
  });

  describe("Depth indentation", () => {
    it("indents each level from the leading edge, so RTL shows the tree too", () => {
      const dividends = createNode({
        account: "Income:US:ETrade:Dividends",
        balanceChildren: { USD: -10 },
      });
      const etrade = createNode({
        account: "Income:US:ETrade",
        balanceChildren: { USD: -10 },
        children: [toChild(dividends)],
      });
      const us = createNode({
        account: "Income:US",
        balanceChildren: { USD: -10 },
        children: [toChild(etrade)],
      });
      const income = createNode({
        account: "Income",
        balanceChildren: { USD: -10 },
        children: [toChild(us)],
      });

      render(<HierarchyList data={[income]} />);

      const headers = screen
        .getAllByRole("rowheader")
        .filter((cell) =>
          /Income|US|ETrade|Dividends/.test(cell.textContent ?? ""),
        )
        .slice(0, 4);
      // A physical `padding-left` pads the trailing side under dir="rtl",
      // which is how Persian rendered every depth flush (w4/177).
      expect(headers.map((cell) => cell.style.paddingInlineStart)).toEqual([
        "8px",
        "28px",
        "48px",
        "68px",
      ]);
      for (const cell of headers) {
        expect(cell.style.paddingLeft).toBe("");
        expect(cell).toHaveClass("text-start");
      }
    });
  });

  describe("amount columns fit the card (w5/1405)", () => {
    // One long account name widened the Account column to its whole length,
    // so at 1280px Adyen's Assets read "14,724,103" with EUR and Other past
    // the card's edge. jsdom has no layout: this runs the cells' real classes
    // through the app's Tailwind; the geometry was measured in a browser.
    const declarations = async (element: Element) => {
      const classes = Array.from(element.classList);
      const rules = parseRules(await compileAppCss(classes));
      return classes.flatMap((name) => {
        const body = rules.get(name) ?? "";
        const media = /@media\s*\(([^)]*)\)/.exec(body)?.[1];
        return Array.from(body.matchAll(/([a-z-]+):\s*([^;]+);/g)).map(
          ([, property, value]) =>
            `${media ? `(${media}) ` : ""}${property}: ${value.trim()}`,
        );
      });
    };
    const leaf =
      "Assets:Current:OtherFinancialAssetsAtAmortizedCostAndOtherReceivables";

    const renderLongLabel = () =>
      render(
        <HierarchyList
          primaryCurrency="EUR"
          data={[
            createNode({
              account: "Assets",
              balanceChildren: { EUR: "14724103000.00" },
              children: [
                toChild(
                  createNode({
                    account: "Assets:Current",
                    balanceChildren: { EUR: "14724103000.00", GBP: "2" },
                    children: [
                      toChild(
                        createNode({
                          account: leaf,
                          balanceChildren: { EUR: "14724103000.00" },
                        }),
                      ),
                    ],
                  }),
                ),
              ],
            }),
          ]}
          summaryRows={[{ label: "Total", balance: { EUR: "1" } }]}
        />,
      );

    it("gives the Account column only what the amounts leave, from sm up", async () => {
      renderLongLabel();
      const [account, euro, other] = screen.getAllByRole("columnheader");

      for (const cell of [account, ...screen.getAllByRole("rowheader")]) {
        const css = await declarations(cell);
        expect(css).toContain("width: 100%");
        expect(css).toContain(
          "(width >= 40rem) max-width: calc(var(--spacing) * 0)",
        );
        // Below sm a card is the screen's width and the table scrolls.
        expect(css).not.toContain("max-width: calc(var(--spacing) * 0)");
      }
      // The amount columns keep their natural width.
      for (const cell of [euro, other]) {
        expect(await declarations(cell)).toEqual(
          expect.arrayContaining(["width: 1px", "white-space: nowrap"]),
        );
      }
      expect(screen.getAllByText("14,724,103,000")).not.toHaveLength(0);
    });

    it("cuts a long label beside its expander and keeps its whole name", async () => {
      renderLongLabel();
      // An unlinked label (no report for it) and a linked one alike.
      const label = screen.getByText(
        "OtherFinancialAssetsAtAmortizedCostAndOtherReceivables",
      );
      const link = screen.getByRole("link", { name: "Assets" });

      expect(label).toHaveAttribute("title", leaf);
      expect(link).toHaveAttribute("title", "Assets");
      for (const element of [label, link]) {
        expect(element).toHaveAttribute("dir", "auto");
        expect(await declarations(element)).toEqual(
          expect.arrayContaining([
            "display: inline-block",
            "max-width: calc(100% - 1.875rem)",
            "overflow: hidden",
            "text-overflow: ellipsis",
            "white-space: nowrap",
          ]),
        );
      }
      // The expander's slot and the label share one line no wider than the
      // cell, so the label never drops under its expander.
      const line = label.parentElement!;
      expect(line.firstElementChild).toHaveClass("w-6");
      expect(await declarations(line)).toEqual(
        expect.arrayContaining([
          "display: inline-block",
          "max-width: 100%",
          "white-space: nowrap",
        ]),
      );
    });

    it("keeps room for a deep row's indent, expander and first characters", async () => {
      renderLongLabel();
      const deep = screen
        .getByText("OtherFinancialAssetsAtAmortizedCostAndOtherReceivables")
        .closest("th")!;

      expect(deep.style.getPropertyValue("--row-indent")).toBe("48px");
      expect(await declarations(deep)).toContain(
        "(width >= 40rem) min-width: calc(var(--row-indent) + 0.75rem + 1.875rem + 4rem)",
      );
    });
  });

  describe("Empty state", () => {
    it("should render empty message when data is empty array", () => {
      render(<HierarchyList data={[]} />);

      expect(screen.getByText("No data found.")).toBeInTheDocument();
    });

    it("should render empty message when data is null", () => {
      render(
        <HierarchyList data={null as unknown as SerializableTreeNode[]} />,
      );

      expect(screen.getByText("No data found.")).toBeInTheDocument();
    });
  });

  describe("Basic rendering", () => {
    it("should render table header with column labels", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
        }),
      ];

      render(<HierarchyList data={data} />);

      expect(screen.getByText("common.accountColumn")).toBeInTheDocument();
      expect(screen.getByText("USD")).toBeInTheDocument();
      expect(screen.getByText("common.otherColumn")).toBeInTheDocument();
    });

    it("should render tree node with account name", () => {
      const data = [
        createNode({
          account: "Assets:Bank",
          balanceChildren: { USD: 1000 },
        }),
      ];

      render(<HierarchyList data={data} />);

      // Top-level rows show the full account path
      expect(screen.getByText("Assets:Bank")).toBeInTheDocument();
      expect(screen.queryByText("Bank")).not.toBeInTheDocument();
    });

    it("should render multiple nodes", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
        }),
        createNode({
          account: "Liabilities",
          balanceChildren: { USD: 500 },
        }),
      ];

      render(<HierarchyList data={data} />);

      expect(screen.getByText("Assets")).toBeInTheDocument();
      expect(screen.getByText("Liabilities")).toBeInTheDocument();
    });
  });

  describe("Balance display", () => {
    it("should display primary currency balance", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1234.56 },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      expect(screen.getByText("1,234.56")).toBeInTheDocument();
    });

    it("should display dash for zero balance", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 0 },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      // There are two dashes - one for primary currency and one for other column
      const dashes = screen.getAllByText("-");
      expect(dashes.length).toBe(2);
    });

    it("shows dashes for exact-decimal zeros in every currency", () => {
      // Totals keep "0.00"/"0" entries for currencies whose legs cancel out;
      // they read as "-" rather than "0 IRAUSD".
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: "0.00", IRAUSD: "0", VACHR: "355" },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      expect(screen.getAllByText("-")).toHaveLength(1);
      expect(screen.queryByText("IRAUSD")).not.toBeInTheDocument();
      expect(screen.getByText("VACHR")).toBeInTheDocument();
    });

    it("should display dash when balance is empty string", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: "" },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      // There are two dashes - one for primary currency and one for other column
      const dashes = screen.getAllByText("-");
      expect(dashes.length).toBe(2);
    });

    it("should use balanceChildren over balance", () => {
      const data = [
        createNode({
          account: "Assets",
          balance: { USD: 500 },
          balanceChildren: { USD: 1000 },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      // Should use balanceChildren value
      expect(screen.getByText("1,000")).toBeInTheDocument();
    });
  });

  describe("Other currencies column", () => {
    it("should display other currencies excluding primary", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000, EUR: 800, GBP: 700 },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      expect(screen.getByText("EUR")).toBeInTheDocument();
      expect(screen.getByText("GBP")).toBeInTheDocument();
    });

    it("should show +N more when more than 3 other currencies", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: {
            USD: 1000,
            EUR: 800,
            GBP: 700,
            JPY: 100000,
            CHF: 900,
          },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      expect(screen.getByText(/\+1 more/)).toBeInTheDocument();
    });

    describe("revealing the omitted amounts", () => {
      /** The reported Assets row: eight commodities, four of them hidden. */
      const eightCommodities = () => [
        createNode({
          account: "Assets",
          balanceChildren: {
            USD: 6763.51,
            GLD: 17,
            ITOT: 95,
            VEA: 36,
            VHT: 39,
            VACHR: 25,
            RGAGX: 394.75,
            VBMPX: 136.632,
          },
        }),
      ];

      it("reveals every hidden commodity, not just the count", () => {
        render(
          <HierarchyList data={eightCommodities()} primaryCurrency="USD" />,
        );
        // Advertised but unreachable before: the count was inert text.
        expect(screen.queryByText("VHT")).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /Assets/ }));

        for (const commodity of ["VHT", "VACHR", "RGAGX", "VBMPX"]) {
          expect(screen.getByText(commodity)).toBeInTheDocument();
        }
        expect(screen.getByText("39")).toBeInTheDocument();
        expect(screen.getByText("136.632")).toBeInTheDocument();
      });

      it("names the control after its account and reports its state", () => {
        render(
          <HierarchyList data={eightCommodities()} primaryCurrency="USD" />,
        );
        const toggle = screen.getByRole("button", { name: /Assets/ });
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute("aria-expanded", "true");
      });

      it("collapses again and keeps focus on the control", () => {
        render(
          <HierarchyList data={eightCommodities()} primaryCurrency="USD" />,
        );
        const toggle = screen.getByRole("button", { name: /Assets/ });
        fireEvent.click(toggle);
        expect(screen.getByText("VHT")).toBeInTheDocument();
        fireEvent.click(toggle);
        expect(screen.queryByText("VHT")).not.toBeInTheDocument();
        // A popover would have moved focus; revealing in place does not.
        expect(screen.getByRole("button", { name: /Assets/ })).toBe(toggle);
      });

      it("shows inverted amounts with the sign the row uses", () => {
        const data = [
          createNode({
            account: "Income",
            inverted: true,
            balanceChildren: {
              USD: -100,
              AAA: -1,
              BBB: -2,
              CCC: -3,
              DDD: -4,
            },
          }),
        ];
        render(<HierarchyList data={data} primaryCurrency="USD" />);
        fireEvent.click(screen.getByRole("button", { name: /Income/ }));
        // Inverted, so the negative balance reads positive, as the visible
        // three already do.
        expect(screen.getByText("4")).toBeInTheDocument();
      });

      it("offers no control when three or fewer are hidden", () => {
        for (const balanceChildren of [
          { USD: 1 },
          { USD: 1, EUR: 2 },
          { USD: 1, EUR: 2, GBP: 3, JPY: 4 },
        ]) {
          const { unmount } = render(
            <HierarchyList
              data={[createNode({ account: "Assets", balanceChildren })]}
              primaryCurrency="USD"
            />,
          );
          expect(
            screen.queryByRole("button", { name: /All amounts/ }),
          ).not.toBeInTheDocument();
          unmount();
        }
      });
    });

    it("should display dash when no other currencies", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="USD" />);

      // Should have dash for other column
      const dashes = screen.getAllByText("-");
      expect(dashes.length).toBeGreaterThan(0);
    });
  });

  describe("Tree expansion", () => {
    it("should expand nodes by default", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
          children: [
            toChild(
              createNode({
                account: "Assets:Bank",
                balanceChildren: { USD: 500 },
              }),
            ),
          ],
        }),
      ];

      render(<HierarchyList data={data} />);

      // Child should be visible by default
      expect(screen.getByText("Bank")).toBeInTheDocument();
    });

    it("should toggle node expansion on click", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
          children: [
            toChild(
              createNode({
                account: "Assets:Bank",
                balanceChildren: { USD: 500 },
              }),
            ),
          ],
        }),
      ];

      render(<HierarchyList data={data} />);

      const toggleButton = screen.getByRole("button", {
        name: "common.toggleAccountChildren",
      });
      expect(toggleButton).toHaveAttribute("aria-expanded", "true");

      // Click to collapse
      fireEvent.click(toggleButton);

      // Child should no longer be visible
      expect(screen.queryByText("Bank")).not.toBeInTheDocument();
      expect(toggleButton).toHaveAttribute("aria-expanded", "false");

      // Click to expand again
      fireEvent.click(toggleButton);

      // Child should be visible again
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(toggleButton).toHaveAttribute("aria-expanded", "true");
    });

    it("keeps clicked branches and applies defaults to untouched branches on a data change", () => {
      const branch = (account: string, child: string) =>
        createNode({
          account,
          children: [toChild(createNode({ account: `${account}:${child}` }))],
        });
      const rows = [
        branch("Assets:Bank", "Checking"),
        branch("Income:Salary", "Primary"),
        branch("Expenses:Food", "Groceries"),
      ];
      const { rerender } = render(
        <HierarchyList data={rows} collapsePatterns={["^Income:Salary$"]} />,
      );
      const toggles = () =>
        screen.getAllByRole("button", { name: "common.toggleAccountChildren" });
      fireEvent.click(toggles()[0]);
      fireEvent.click(toggles()[1]);

      rerender(
        <HierarchyList
          data={structuredClone(rows)}
          collapsePatterns={["^Income:Salary$"]}
        />,
      );
      expect(
        toggles().map((button) => button.getAttribute("aria-expanded")),
      ).toEqual(["false", "true", "true"]);

      rerender(
        <HierarchyList
          data={[...structuredClone(rows), branch("Equity:Capital", "Opening")]}
          collapsePatterns={["^Income:Salary$", "^Expenses:Food$"]}
        />,
      );
      expect(
        toggles().map((button) => button.getAttribute("aria-expanded")),
      ).toEqual(["false", "true", "false", "true"]);
    });

    it("collapses a branch a pattern matches and keeps the others open", () => {
      const tree = (account: string, ...children: SerializableTreeNode[]) =>
        createNode({ account, children: children.map(toChild) });
      render(
        <HierarchyList
          data={[
            tree(
              "Assets",
              tree(
                "Assets:US",
                tree("Assets:US:Bank", tree("Assets:US:Bank:Checking")),
              ),
            ),
          ]}
          collapsePatterns={[".*:.*:.*"]}
        />,
      );
      expect(
        screen
          .getAllByRole("button", { name: "common.toggleAccountChildren" })
          .map((button) => button.getAttribute("aria-expanded")),
      ).toEqual(["true", "true", "false"]);
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(screen.queryByText("Checking")).not.toBeInTheDocument();
    });

    it("restores a branch only in its table and history entry", () => {
      sessionStorage.clear();
      location.pathname = "/ledger/alice/book/cash-flow";
      location.state = { __TSR_index: 1, __TSR_key: "original" };
      const rows = [
        createNode({
          account: "Assets:Bank",
          children: [toChild(createNode({ account: "Assets:Bank:Checking" }))],
        }),
      ];
      const tables = () => (
        <StatementBranchChoices>
          <HierarchyList data={rows} branchTable="operating" />
          <HierarchyList data={rows} branchTable="investing" />
        </StatementBranchChoices>
      );
      const toggles = () =>
        screen.getAllByRole("button", { name: "common.toggleAccountChildren" });
      const first = render(tables());
      fireEvent.click(toggles()[0]);
      expect(toggles()[0]).toHaveAttribute("aria-expanded", "false");
      expect(toggles()[1]).toHaveAttribute("aria-expanded", "true");
      first.unmount();

      const back = render(tables());
      expect(toggles()[0]).toHaveAttribute("aria-expanded", "false");
      expect(toggles()[1]).toHaveAttribute("aria-expanded", "true");
      back.unmount();

      location.state = { __TSR_index: 1, __TSR_key: "another-visit" };
      const fresh = render(tables());
      expect(toggles()[0]).toHaveAttribute("aria-expanded", "true");
      expect(toggles()[1]).toHaveAttribute("aria-expanded", "true");
      fresh.unmount();

      location.pathname = "/ledger/alice/another-book/cash-flow";
      location.state = { __TSR_index: 1, __TSR_key: "original" };
      render(tables());
      expect(toggles()[0]).toHaveAttribute("aria-expanded", "true");
      expect(toggles()[1]).toHaveAttribute("aria-expanded", "true");
    });
  });

  describe("amount disclosure on an expandable account", () => {
    const otherAmounts = {
      GLD: 17,
      ITOT: 95,
      VEA: 36,
      VHT: 39,
      VACHR: 25,
      RGAGX: 394.75,
      VBMPX: 136.632,
    };
    const balances = { USD: 3609.87, ...otherAmounts };

    function expandedAssets() {
      const checking = createNode({
        account: "Assets:US:Checking",
        balance: { USD: 10 },
        balanceChildren: { USD: 10 },
      });
      const us = createNode({
        account: "Assets:US",
        balance: { USD: 3599.87, ...otherAmounts },
        balanceChildren: balances,
        children: [toChild(checking)],
      });
      return [
        createNode({
          account: "Assets",
          balanceChildren: balances,
          children: [toChild(us)],
        }),
      ];
    }

    function parentControls() {
      const account = screen.getByRole("link", { name: "Assets:US" });
      const row = account.closest("tr")!;
      const expander = within(row).getByRole("button", {
        name: "common.toggleAccountChildren",
      });
      const disclosure = within(row).getByRole("button", {
        name: "All amounts for Assets:US",
      });
      const [primaryCell, otherCell] = within(row).getAllByRole("cell");
      return { account, row, expander, disclosure, primaryCell, otherCell };
    }

    function expectBranchVisible(expander: HTMLElement, rowCount = 4) {
      expect(expander).toHaveAttribute("aria-expanded", "true");
      expect(
        screen.getByRole("link", { name: "Assets:US:Checking" }),
      ).toBeVisible();
      expect(
        screen.getByRole("rowheader", { name: "Assets:US:Checking" }),
      ).toBeVisible();
      expect(screen.getAllByRole("row")).toHaveLength(rowCount);
    }

    function expectAllAmounts(cell: HTMLElement) {
      for (const [unit, amount] of Object.entries(otherAmounts)) {
        expect(within(cell).getByText(unit)).toBeVisible();
        expect(within(cell).getByText(amount.toLocaleString())).toBeVisible();
      }
    }

    it.each(["pointer", "Enter"] as const)(
      "%s reveal and hide leave the expanded branch and descendant visible",
      async (activation) => {
        render(<HierarchyList data={expandedAssets()} primaryCurrency="USD" />);
        const user = userEvent.setup();
        const { row, expander, disclosure, primaryCell, otherCell } =
          parentControls();
        const child = screen.getByRole("rowheader", {
          name: "Assets:US:Checking",
        });
        const activate = async () => {
          if (activation === "pointer") await user.click(disclosure);
          else {
            disclosure.focus();
            await user.keyboard("{Enter}");
          }
        };
        expectBranchVisible(expander);
        expect(disclosure).toHaveAttribute("aria-expanded", "false");
        expect(disclosure).toHaveTextContent("+4 more");
        expect(within(otherCell).queryByText("VHT")).not.toBeInTheDocument();
        expect(within(primaryCell).getByText("3,609.87")).toBeVisible();

        await activate();

        // The real parent row has its own click handler. A leaf or standalone
        // amount cell would pass even when this button collapsed the branch.
        expectBranchVisible(expander);
        expect(
          screen.getByRole("rowheader", { name: "Assets:US:Checking" }),
        ).toBe(child);
        expect(disclosure).toHaveAttribute("aria-expanded", "true");
        expect(disclosure).toHaveTextContent("Show less");
        expect(disclosure).toHaveFocus();
        expectAllAmounts(otherCell);
        expect(within(row).getAllByRole("cell")).toHaveLength(2);
        expect(within(primaryCell).getByText("3,609.87")).toBeVisible();

        await activate();

        expectBranchVisible(expander);
        expect(
          screen.getByRole("rowheader", { name: "Assets:US:Checking" }),
        ).toBe(child);
        expect(disclosure).toHaveAttribute("aria-expanded", "false");
        expect(disclosure).toHaveTextContent("+4 more");
        expect(disclosure).toHaveFocus();
        for (const unit of ["GLD", "ITOT", "RGAGX"])
          expect(within(otherCell).getByText(unit)).toBeVisible();
        for (const unit of ["VHT", "VACHR", "VEA", "VBMPX"])
          expect(within(otherCell).queryByText(unit)).not.toBeInTheDocument();
      },
    );

    it("keeps ordinary row clicks, dedicated expanders, and account links independent", async () => {
      render(<HierarchyList data={expandedAssets()} primaryCurrency="USD" />);
      const user = userEvent.setup();
      const { account, expander, disclosure, primaryCell, otherCell } =
        parentControls();
      await user.click(disclosure);
      expectBranchVisible(expander);
      expectAllAmounts(otherCell);

      await user.click(primaryCell);
      expect(expander).toHaveAttribute("aria-expanded", "false");
      expect(
        screen.queryByRole("link", { name: "Assets:US:Checking" }),
      ).not.toBeInTheDocument();
      expect(disclosure).toHaveAttribute("aria-expanded", "true");
      expectAllAmounts(otherCell);

      await user.click(expander);
      expectBranchVisible(expander);
      expect(disclosure).toHaveAttribute("aria-expanded", "true");

      // The Link stub leaves the native event intact. Prevent only browser
      // navigation, as the real router does; bubbling is still observable.
      account.addEventListener("click", (event) => event.preventDefault());
      expect(account).toHaveAttribute(
        "href",
        "/ledger/alice/book/account/Assets:US",
      );
      await user.click(account);
      expectBranchVisible(expander);
      expect(disclosure).toHaveAttribute("aria-expanded", "true");

      await user.click(expander);
      expect(expander).toHaveAttribute("aria-expanded", "false");
      expect(
        screen.queryByRole("rowheader", { name: "Assets:US:Checking" }),
      ).not.toBeInTheDocument();
      expander.focus();
      await user.keyboard("{Enter}");
      expectBranchVisible(expander);
      expectAllAmounts(otherCell);
    });

    it("keeps a summary disclosure usable without changing account expansion", async () => {
      render(
        <HierarchyList
          data={expandedAssets()}
          primaryCurrency="USD"
          summaryRows={[{ label: "Total Assets", balance: balances }]}
        />,
      );
      const user = userEvent.setup();
      const { expander, disclosure: parentDisclosure } = parentControls();
      const summary = screen
        .getByRole("rowheader", { name: "Total Assets" })
        .closest("tr")!;
      const disclosure = within(summary).getByRole("button", {
        name: "All amounts for Total Assets",
      });
      const otherCell = within(summary).getAllByRole("cell")[1];
      expect(within(summary).queryByRole("link")).not.toBeInTheDocument();
      expect(within(summary).getAllByRole("button")).toHaveLength(1);
      expect(disclosure).toHaveAttribute("aria-expanded", "false");
      expectBranchVisible(expander, 5);

      disclosure.focus();
      await user.keyboard("{Enter}");
      expectAllAmounts(otherCell);
      expect(disclosure).toHaveAttribute("aria-expanded", "true");
      expect(disclosure).toHaveFocus();
      expectBranchVisible(expander, 5);
      expect(parentDisclosure).toHaveAttribute("aria-expanded", "false");

      await user.click(disclosure);
      expect(disclosure).toHaveAttribute("aria-expanded", "false");
      expect(disclosure).toHaveTextContent("+4 more");
      expect(disclosure).toHaveFocus();
      expect(within(otherCell).queryByText("VHT")).not.toBeInTheDocument();
      expectBranchVisible(expander, 5);
    });
  });

  describe("Account navigation", () => {
    it("should render the account name as a link to the account page", () => {
      const data = [
        createNode({
          account: "Assets:Bank",
          balanceChildren: { USD: 1000 },
        }),
      ];

      render(<HierarchyList data={data} />);

      expect(screen.getByRole("link", { name: "Assets:Bank" })).toHaveAttribute(
        "href",
        "/ledger/alice/book/account/Assets:Bank",
      );
    });
  });

  describe("Primary currency handling", () => {
    it("should use default USD as primary currency", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000, EUR: 800 },
        }),
      ];

      render(<HierarchyList data={data} />);

      // USD column should show the USD value in header
      expect(screen.getByText("USD")).toBeInTheDocument();
    });

    it("should use specified primary currency", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000, EUR: 800 },
        }),
      ];

      render(<HierarchyList data={data} primaryCurrency="EUR" />);

      // EUR should be in header
      expect(screen.getByText("EUR")).toBeInTheDocument();
    });
  });

  describe("Nested hierarchy", () => {
    it("should render deeply nested structure", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 3000 },
          children: [
            toChild(
              createNode({
                account: "Assets:Bank",
                balanceChildren: { USD: 2000 },
                children: [
                  toChild(
                    createNode({
                      account: "Assets:Bank:Checking",
                      balanceChildren: { USD: 1000 },
                    }),
                  ),
                ],
              }),
            ),
          ],
        }),
      ];

      render(<HierarchyList data={data} />);

      expect(screen.getByText("Assets")).toBeInTheDocument();
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(screen.getByText("Checking")).toBeInTheDocument();
    });
  });

  describe("className prop", () => {
    it("should apply custom className", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
        }),
      ];

      const { container } = render(
        <HierarchyList data={data} className="custom-class" />,
      );

      // The scroll container should have the custom class
      expect(container.querySelector(".custom-class")).toBeInTheDocument();
    });
  });

  describe("declared role indicator (cash-flow rows)", () => {
    const withRoleSource = (
      node: SerializableTreeNode,
      roleSource: "declared" | "heuristic",
    ): SerializableTreeNode =>
      ({ ...node, roleSource }) as SerializableTreeNode;

    it("marks declared rows with the declared badge", () => {
      const data = [
        withRoleSource(
          createNode({
            account: "Expenses:Rent",
            balanceChildren: { USD: -1500 },
          }),
          "declared",
        ),
      ];

      render(<HierarchyList data={data} />);

      const badge = screen.getByText("page.cashFlow.declaredRoleBadge");
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveAttribute(
        "title",
        "page.cashFlow.declaredRoleTooltip",
      );
    });

    it("leaves heuristic rows unmarked", () => {
      const data = [
        withRoleSource(
          createNode({
            account: "Expenses:Rent",
            balanceChildren: { USD: -1500 },
          }),
          "heuristic",
        ),
      ];

      render(<HierarchyList data={data} />);

      expect(
        screen.queryByText("page.cashFlow.declaredRoleBadge"),
      ).not.toBeInTheDocument();
    });

    it("renders no badge for nodes without a role source", () => {
      const data = [
        createNode({
          account: "Assets:Bank",
          balanceChildren: { USD: 1000 },
        }),
      ];

      render(<HierarchyList data={data} />);

      expect(
        screen.queryByText("page.cashFlow.declaredRoleBadge"),
      ).not.toBeInTheDocument();
    });
  });

  describe("summary rows (plain totals below the tree)", () => {
    it("renders summary labels as plain text, not account links", () => {
      const data = [
        createNode({
          account: "Expenses:Rent",
          balanceChildren: { USD: -1500 },
        }),
      ];

      render(
        <HierarchyList
          data={data}
          summaryRows={[
            {
              label: "Operating Activities",
              balance: { USD: -1500 },
              bold: true,
            },
          ]}
        />,
      );

      // The tree row links to the real account; the summary label does not
      // link anywhere.
      expect(
        screen.getByRole("link", { name: "Expenses:Rent" }),
      ).toHaveAttribute("href", "/ledger/alice/book/account/Expenses:Rent");
      expect(screen.getByText("Operating Activities")).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: "Operating Activities" }),
      ).not.toBeInTheDocument();
      expect(screen.getAllByRole("link")).toHaveLength(1);
    });

    it("places summary rows below every tree row", () => {
      const { container } = render(
        <HierarchyList
          data={[
            createNode({
              account: "Expenses:Rent",
              balanceChildren: { USD: -1500 },
            }),
            createNode({
              account: "Income:Salary",
              balanceChildren: { USD: 5000 },
            }),
          ]}
          summaryRows={[
            { label: "Operating Activities", balance: { USD: 3500 } },
          ]}
        />,
      );

      const text = container.textContent ?? "";
      const totalAt = text.indexOf("Operating Activities");
      expect(totalAt).toBeGreaterThan(text.indexOf("Expenses:Rent"));
      expect(totalAt).toBeGreaterThan(text.indexOf("Income:Salary"));
    });

    it("emphasizes bold summary rows only", () => {
      render(
        <HierarchyList
          data={[]}
          summaryRows={[
            { label: "Opening", balance: { USD: 1000 } },
            { label: "Net change", balance: { USD: 250 }, bold: true },
          ]}
        />,
      );

      expect(
        screen.getByText("Net change").closest(".font-semibold"),
      ).not.toBeNull();
      expect(screen.getByText("Opening").closest(".font-semibold")).toBeNull();
    });

    it("formats summary amounts through the same columns as tree rows", () => {
      render(
        <HierarchyList
          data={[
            createNode({
              account: "Assets:Bank",
              balanceChildren: { USD: 1000 },
            }),
          ]}
          primaryCurrency="USD"
          summaryRows={[
            { label: "Empty section total", balance: {} },
            {
              label: "Multi-currency total",
              balance: { USD: 250.5, EUR: 100 },
            },
          ]}
        />,
      );

      // Dashes: the tree row's other column, and both columns of the empty
      // summary row.
      expect(screen.getAllByText("-")).toHaveLength(3);
      // Primary-currency amount and other-currency amount both render.
      expect(screen.getByText("250.5")).toBeInTheDocument();
      expect(screen.getByText("EUR")).toBeInTheDocument();
    });

    it("renders the header and summary rows when the tree is empty", () => {
      render(
        <HierarchyList
          data={[]}
          summaryRows={[{ label: "Financing Activities", balance: {} }]}
        />,
      );

      expect(screen.getByText("Financing Activities")).toBeInTheDocument();
      expect(screen.queryByText("No data found.")).not.toBeInTheDocument();
      expect(screen.getByText("common.accountColumn")).toBeInTheDocument();
    });
  });

  describe("plain-text copy (w3-routine/676)", () => {
    // Chrome's plain-text copy breaks the line around every block, flex
    // items included, so a row whose cells hold flex rows or block amounts
    // copied as "Assets", "80,149.81" and "25 VACHR" on lines of their own.
    // jsdom has no layout: copiedPlainText reads that rule off the markup.
    const copiedRows = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => copiedPlainText(row));

    it("copies each row as one line of tab-separated cells", () => {
      render(
        <HierarchyList
          data={[
            createNode({
              account: "Assets",
              balanceChildren: { USD: 80149.81, VACHR: 25 },
              children: [
                toChild(
                  createNode({
                    account: "Assets:Bank",
                    balanceChildren: { USD: 100, EUR: 2, GBP: 3 },
                  }),
                ),
              ],
            }),
            createNode({
              account: "Equity:Earnings:Current",
              balanceChildren: { USD: 50 },
            }),
          ]}
          summaryRows={[
            { label: "Net Profit", balance: { USD: -100, VACHR: 13 } },
          ]}
        />,
      );

      // Linked, unlinked and summary labels; one amount, several, a dash.
      expect(screen.getByRole("link", { name: "Assets" })).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: "Equity:Earnings:Current" }),
      ).not.toBeInTheDocument();
      expect(copiedRows()).toEqual([
        "Assets\t80,149.81\t25 VACHR",
        "Bank\t100\t2 EUR 3 GBP",
        "Equity:Earnings:Current\t50\t-",
        "Net Profit\t-100\t13 VACHR",
      ]);
    });

    it("leaves the declared marker and the more control out of a copy", () => {
      render(
        <HierarchyList
          data={[
            {
              ...createNode({
                account: "Income:Salary",
                balanceChildren: { USD: -5000, EUR: 1, GBP: 2, JPY: 3, CHF: 4 },
              }),
              roleSource: "declared",
            } as SerializableTreeNode,
          ]}
        />,
      );

      expect(
        screen.getByText("page.cashFlow.declaredRoleBadge"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /All amounts/ })).toBeVisible();
      expect(copiedRows()).toEqual([
        "Income:Salary\t-5,000\t4 CHF 1 EUR 2 GBP",
      ]);
    });
  });

  describe("native table semantics", () => {
    it("exposes a named table with column headers and row headers", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
          children: [
            toChild(
              createNode({
                account: "Assets:Bank",
                balanceChildren: { USD: 500 },
              }),
            ),
          ],
        }),
      ];

      render(
        <HierarchyList
          data={data}
          ariaLabel="Trial Balance overview"
          summaryRows={[{ label: "Total", balance: { USD: 1000 }, bold: true }]}
        />,
      );

      const table = screen.getByRole("table", {
        name: "Trial Balance overview",
      });
      expect(table).toBeInTheDocument();
      expect(
        screen.getByRole("columnheader", { name: "common.accountColumn" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("columnheader", { name: "USD" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("columnheader", { name: "common.otherColumn" }),
      ).toBeInTheDocument();

      const rows = screen.getAllByRole("row");
      // header + Assets + Bank + Total
      expect(rows).toHaveLength(4);
      expect(
        screen.getByRole("rowheader", { name: "Assets" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("rowheader", { name: "Assets:Bank" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("rowheader", { name: "Total" }),
      ).toBeInTheDocument();
    });

    it("removes collapsed descendants from the accessibility tree", () => {
      const data = [
        createNode({
          account: "Assets",
          balanceChildren: { USD: 1000 },
          children: [
            toChild(
              createNode({
                account: "Assets:Bank",
                balanceChildren: { USD: 500 },
              }),
            ),
          ],
        }),
      ];

      render(<HierarchyList data={data} ariaLabel="Statement" />);

      expect(screen.getAllByRole("row")).toHaveLength(3);
      fireEvent.click(
        screen.getByRole("button", { name: "common.toggleAccountChildren" }),
      );
      expect(screen.getAllByRole("row")).toHaveLength(2);
      expect(
        screen.queryByRole("rowheader", { name: "Assets:Bank" }),
      ).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: "common.toggleAccountChildren" }),
      );
      expect(screen.getAllByRole("row")).toHaveLength(3);
      expect(
        screen.getByRole("rowheader", { name: "Assets:Bank" }),
      ).toBeInTheDocument();
    });

    it("associates the table with an existing heading via aria-labelledby", () => {
      render(
        <>
          <h3 id="bs-assets">Assets</h3>
          <HierarchyList
            data={[
              createNode({
                account: "Assets:Cash",
                balanceChildren: { USD: 10 },
              }),
            ]}
            ariaLabelledBy="bs-assets"
          />
        </>,
      );

      expect(screen.getByRole("table", { name: "Assets" })).toBeInTheDocument();
    });
  });
});

describe("HierarchyList scroll region (w0/014)", () => {
  it("is a named, keyboard-focusable region even without any links", async () => {
    const user = userEvent.setup();
    render(
      <HierarchyList
        data={[]}
        ariaLabel="Net Profit"
        summaryRows={[
          { label: "Net Profit", balance: { USD: -100, VACHR: 13 } },
        ]}
      />,
    );
    const region = screen.getByRole("region", { name: "Net Profit" });
    expect(region).toHaveClass("overflow-x-auto");

    await user.tab();
    expect(region).toHaveFocus();
  });

  it("fades the edge where amounts are cut off, solid at that edge", async () => {
    // Persian drew it on the left but solid toward the middle, so "VACHR"
    // read as a faded "VA" and a solid "CHR" (w5/1303).
    render(
      <HierarchyList
        data={[]}
        ariaLabel="Net Profit"
        summaryRows={[{ label: "Net Profit", balance: { USD: -100 } }]}
      />,
    );
    const region = screen.getByRole("region", { name: "Net Profit" });
    Object.defineProperty(region, "scrollWidth", { value: 350 });
    fireEvent.scroll(region);
    const fade = region.nextElementSibling!;
    expect(fade).toHaveAttribute("aria-hidden", "true");
    expect(await edgeFadeSides(fade)).toEqual({
      ltr: { edge: "right", solid: "right" },
      rtl: { edge: "left", solid: "left" },
    });
  });

  it.each(["ltr", "rtl"])(
    "only fades remaining columns after scroll or table resize (%s, w5/1540)",
    (direction) => {
      const callbacks = new Map<Element, () => void>();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(private readonly measure: () => void) {}
          observe(element: Element) {
            callbacks.set(element, this.measure);
          }
          disconnect() {
            callbacks.clear();
          }
        },
      );

      try {
        render(
          <div dir={direction}>
            <HierarchyList
              data={[]}
              ariaLabel="Net Profit"
              summaryRows={[{ label: "Net Profit", balance: { USD: -100 } }]}
            />
          </div>,
        );
        const region = screen.getByRole("region", { name: "Net Profit" });
        const table = screen.getByRole("table", { name: "Net Profit" });
        let width = 320;
        Object.defineProperties(region, {
          clientWidth: { value: 320 },
          scrollWidth: { get: () => width },
        });
        expect(region.nextElementSibling).toBeNull();

        // Expanding a row can change the table width while the box stays put.
        width = 410;
        act(() => callbacks.get(table)?.());
        expect(region.nextElementSibling).toHaveAttribute(
          "aria-hidden",
          "true",
        );

        const sign = direction === "rtl" ? -1 : 1;
        region.scrollLeft = sign * 87;
        fireEvent.scroll(region);
        expect(region.nextElementSibling).toHaveAttribute(
          "aria-hidden",
          "true",
        );
        region.scrollLeft = sign * 88;
        fireEvent.scroll(region);
        expect(region.nextElementSibling).toBeNull();
        region.scrollLeft = sign * 40;
        fireEvent.scroll(region);
        expect(region.nextElementSibling).toHaveAttribute(
          "aria-hidden",
          "true",
        );

        width = 320;
        region.scrollLeft = 0;
        act(() => callbacks.get(table)?.());
        expect(region.nextElementSibling).toBeNull();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});

describe("HierarchyListCard landmarks (w5/1240)", () => {
  it("is one landmark named by its heading, scrolled through a named group", async () => {
    const user = userEvent.setup();
    render(
      <HierarchyListCard
        title="Assets List"
        description="Balances by account"
        data={{
          __typename: "SerializableTreeNode",
          account: "Assets",
          balance: {},
          balanceChildren: { USD: 10 },
          cost: null,
          costChildren: null,
          children: [],
          hasTxns: false,
        }}
      />,
    );
    // The card's section and its table's scroll container both took the
    // heading's name, so landmark navigation listed every card twice.
    const cards = screen.getAllByRole("region", { name: "Assets List" });
    expect(cards).toHaveLength(1);

    // The scroll container keeps its name and its tab stop (w0/014).
    const scroller = screen.getByRole("group", { name: "Assets List" });
    expect(scroller).toHaveClass("overflow-x-auto");
    expect(cards[0]).toContainElement(scroller);
    await user.tab();
    expect(scroller).toHaveFocus();

    const rules = parseRules(await compileAppCss([...scroller.classList]));
    expect(rules.get("focus-visible:ring-inset") ?? "").toContain(
      "--tw-ring-inset: inset;",
    );
    expect(rules.get("focus-visible:ring-2") ?? "").toContain("box-shadow:");
  });
});
