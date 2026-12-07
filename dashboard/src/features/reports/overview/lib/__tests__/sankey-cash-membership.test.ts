/**
 * Overview's Cash Flow diagram decides cash account by account, by the Cash
 * Flow page's rule (w5/1289): a declared role decides for its own account,
 * and an undeclared account is cash when its parent is cash or its own name
 * matches. Every tree here has a node for every parent, as the API returns
 * it, because the defect hid in that shape.
 */
import { describe, expect, it } from "vitest";
import {
  buildCashFlowStatement,
  toAccountMetaMap,
} from "@/features/reports/cash-flow/lib/model";
import {
  SAVINGS_NODE,
  SHORTFALL_NODE,
  transformToSankeyData,
  type SankeyData,
} from "../sankey-data-transformer";
import { accountTree } from "@/features/reports/cash-flow/lib/__tests__/fixtures/account-tree";

type Change = [account: string, amount: string];

/** One root's period changes as the API's tree: a node for every parent. */
const tree = (root: string, changes: readonly Change[]) =>
  accountTree(
    root,
    new Map(changes.map(([account, amount]) => [account, { USD: amount }])),
  );

/** Open-directive metadata declaring each account's `cash-flow-role`. */
const roleMeta = (roles: Record<string, string>) =>
  toAccountMetaMap(
    Object.entries(roles).map(([account, role]) => ({
      account,
      meta: { "cash-flow-role": role },
    })),
  );

function diagram(
  changes: readonly Change[],
  {
    meta = {},
    depth = 2,
    expandSingleSource = true,
    roots = ["Income", "Expenses", "Assets", "Liabilities"],
  }: {
    meta?: Record<string, string>;
    depth?: 1 | 2 | 3;
    expandSingleSource?: boolean;
    roots?: [string, string, string, string];
  } = {},
): SankeyData {
  const [income, expenses, assets, liabilities] = roots;
  return transformToSankeyData({
    incomeHierarchyData: tree(income, changes),
    expensesHierarchyData: tree(expenses, changes),
    assetsHierarchyData: tree(assets, changes),
    liabilitiesHierarchyData: tree(liabilities, changes),
    depth,
    preferredCurrency: "USD",
    accountMeta: roleMeta(meta),
    expandSingleSource,
  });
}

/** Each flow as `source → target amount`, in the order the diagram adds them. */
const flows = (data: SankeyData) =>
  data.links.map((link) => `${link.source} → ${link.target} ${link.exact}`);

const INVESTING_CD = { "Assets:Us:Bank:CD": "investing" };

// The repro's entries (w5/1289), with shorter names.
const MARCH: Change[] = [
  ["Income:Pay", "-1000.00"],
  ["Expenses:Food", "300.00"],
  ["Assets:Us:Bank:Checking", "200.00"],
  ["Assets:Us:Bank:CD", "500.00"],
];
// A line of credit declared cash, with a loan under it declared financing.
const LINE_OF_CREDIT: Change[] = [
  ["Expenses:Food", "300.00"],
  ["Liabilities:Line:Loan", "-200.00"],
  ["Liabilities:Line", "-100.00"],
];
const LINE_OF_CREDIT_ROLES = {
  "Liabilities:Line": "cash",
  "Liabilities:Line:Loan": "financing",
};
const APRIL: Change[] = [
  ["Expenses:Repairs", "400.00"],
  ["Assets:Us:Bank:Checking", "100.00"],
  ["Assets:Us:Bank:CD", "-500.00"],
];

describe("Overview's diagram under a cash-named parent (w5/1289)", () => {
  it("draws March's CD declared investing as 500.00 and To cash 200.00", () => {
    expect(flows(diagram(MARCH, { meta: INVESTING_CD }))).toEqual([
      "Income:Pay → Cash Flow 1000.00",
      "Cash Flow → Expenses:Food 300.00",
      "Cash Flow → Assets:Us:Bank:CD 500.00",
      `Cash Flow → ${SAVINGS_NODE} 200.00`,
    ]);
  });

  it("draws April's maturing CD coming in, with To cash 100.00 and no From cash", () => {
    const data = diagram(APRIL, { meta: INVESTING_CD });
    expect(flows(data)).toEqual([
      "Cash Flow → Expenses:Repairs 400.00",
      "Assets:Us:Bank:CD → Cash Flow 500.00",
      `Cash Flow → ${SAVINGS_NODE} 100.00`,
    ]);
    expect(data.nodes.map((node) => node.name)).not.toContain(SHORTFALL_NODE);
  });

  it("names a CD under a second-level bank after the CD, not the bank", () => {
    const data = diagram(
      [
        ["Income:Pay", "-1000.00"],
        ["Expenses:Food", "300.00"],
        ["Assets:MyBank:Checking", "200.00"],
        ["Assets:MyBank:CD", "500.00"],
      ],
      { meta: { "Assets:MyBank:CD": "investing" } },
    );
    expect(flows(data)).toContain("Cash Flow → Assets:MyBank:CD 500.00");
    expect(data.nodes.map((node) => node.name)).not.toContain("Assets:MyBank");
  });

  it("names each contribution after its shortest part that is not cash, at every depth", () => {
    const names = ([1, 2, 3] as const).map((depth) =>
      diagram(MARCH, {
        meta: INVESTING_CD,
        depth,
        expandSingleSource: false,
      })
        .links.filter((link) => link.exact === "500.00")
        .map((link) => link.target),
    );
    expect(names).toEqual([
      ["Assets"],
      ["Assets:Us"],
      // Assets:Us:Bank is cash, so the CD is drawn under its own name.
      ["Assets:Us:Bank:CD"],
    ]);
  });

  it("reads renamed roots by the same rule", () => {
    const data = diagram(
      [
        ["Revenus:Paie", "-1000.00"],
        ["Charges:Food", "300.00"],
        ["Actifs:Us:Bank:Checking", "200.00"],
        ["Actifs:Us:Bank:CD", "500.00"],
      ],
      {
        meta: { "Actifs:Us:Bank:CD": "investing" },
        roots: ["Revenus", "Charges", "Actifs", "Passifs"],
      },
    );
    expect(flows(data)).toEqual([
      "Revenus:Paie → Cash Flow 1000.00",
      "Cash Flow → Charges:Food 300.00",
      "Cash Flow → Actifs:Us:Bank:CD 500.00",
      `Cash Flow → ${SAVINGS_NODE} 200.00`,
    ]);
  });

  it("keeps the Broker control unchanged: an undeclared CD outside a bank is investing", () => {
    expect(
      flows(
        diagram([
          ["Income:Pay", "-1000.00"],
          ["Expenses:Food", "300.00"],
          ["Assets:Us:Bank:Checking", "200.00"],
          ["Assets:Us:Broker:CD", "500.00"],
        ]),
      ),
    ).toEqual([
      "Income:Pay → Cash Flow 1000.00",
      "Cash Flow → Expenses:Food 300.00",
      "Cash Flow → Assets:Us:Broker:CD 500.00",
      `Cash Flow → ${SAVINGS_NODE} 200.00`,
    ]);
  });

  it("keeps the Locked:Savings control unchanged: declared investing under a non-cash parent", () => {
    expect(
      flows(
        diagram(
          [
            ["Income:Pay", "-200.00"],
            ["Assets:Us:Bank:Checking", "50.00"],
            ["Assets:Us:Locked:Savings", "150.00"],
          ],
          { meta: { "Assets:Us:Locked:Savings": "investing" } },
        ),
      ),
    ).toEqual([
      "Income:Pay → Cash Flow 200.00",
      "Cash Flow → Assets:Us:Locked:Savings 150.00",
      `Cash Flow → ${SAVINGS_NODE} 50.00`,
    ]);
  });

  it("keeps an undeclared sub-account of a declared-cash account as cash", () => {
    const data = diagram(
      [
        ["Income:Pay", "-1000.00"],
        ["Expenses:Food", "300.00"],
        ["Assets:Revolut", "200.00"],
        ["Assets:Revolut:Vault", "500.00"],
      ],
      { meta: { "Assets:Revolut": "cash" } },
    );
    expect(flows(data)).toEqual([
      "Income:Pay → Cash Flow 1000.00",
      "Cash Flow → Expenses:Food 300.00",
      `Cash Flow → ${SAVINGS_NODE} 700.00`,
    ]);
  });

  it("keeps an undeclared sub-account of a cash-named account as cash", () => {
    expect(
      flows(
        diagram([
          ["Income:Pay", "-1000.00"],
          ["Expenses:Food", "300.00"],
          ["Assets:Checking", "200.00"],
          ["Assets:Checking:Vacation", "500.00"],
        ]),
      ),
    ).toEqual([
      "Income:Pay → Cash Flow 1000.00",
      "Cash Flow → Expenses:Food 300.00",
      `Cash Flow → ${SAVINGS_NODE} 700.00`,
    ]);
  });

  it("draws a bank CD beside a brokerage holding as two asset flows", () => {
    expect(
      flows(
        diagram(
          [
            ["Income:Pay", "-1000.00"],
            ["Expenses:Food", "300.00"],
            ["Assets:MyBank:Checking", "100.00"],
            ["Assets:MyBank:CD", "500.00"],
            ["Assets:Broker:VTI", "100.00"],
          ],
          { meta: { "Assets:MyBank:CD": "investing" } },
        ),
      ),
    ).toEqual([
      "Income:Pay → Cash Flow 1000.00",
      "Cash Flow → Expenses:Food 300.00",
      "Cash Flow → Assets:Broker 100.00",
      "Cash Flow → Assets:MyBank:CD 500.00",
      `Cash Flow → ${SAVINGS_NODE} 100.00`,
    ]);
  });

  it("draws a financing sub-account of a declared-cash liability", () => {
    expect(
      flows(diagram(LINE_OF_CREDIT, { meta: LINE_OF_CREDIT_ROLES })),
    ).toEqual([
      "Cash Flow → Expenses:Food 300.00",
      "Liabilities:Line:Loan → Cash Flow 200.00",
      `${SHORTFALL_NODE} → Cash Flow 100.00`,
    ]);
  });

  it("never draws a cash parent's own money, only its investing sub-account", () => {
    expect(
      flows(
        diagram(
          [
            ["Income:Pay", "-600.00"],
            ["Assets:Bank", "100.00"],
            ["Assets:Bank:CD", "500.00"],
          ],
          { meta: { "Assets:Bank:CD": "investing" } },
        ),
      ),
    ).toEqual([
      "Income:Pay → Cash Flow 600.00",
      "Cash Flow → Assets:Bank:CD 500.00",
      `Cash Flow → ${SAVINGS_NODE} 100.00`,
    ]);
  });

  it("keeps an account with an invalid role under a cash parent as cash", () => {
    expect(
      flows(diagram(MARCH, { meta: { "Assets:Us:Bank:CD": "Investing" } })),
    ).toEqual([
      "Income:Pay → Cash Flow 1000.00",
      "Cash Flow → Expenses:Food 300.00",
      `Cash Flow → ${SAVINGS_NODE} 700.00`,
    ]);
  });

  it("keeps Income declared cash as a source", () => {
    expect(
      flows(
        diagram(MARCH, { meta: { ...INVESTING_CD, "Income:Pay": "cash" } }),
      ),
    ).toContain("Income:Pay → Cash Flow 1000.00");
  });
});

describe("Overview's diagram and the Cash Flow page agree", () => {
  const cases: Array<[string, Change[], Record<string, string>]> = [
    ["March, CD declared investing under a bank", MARCH, INVESTING_CD],
    ["April, the CD matures", APRIL, INVESTING_CD],
    [
      "a declared-cash liability with a financing loan",
      LINE_OF_CREDIT,
      LINE_OF_CREDIT_ROLES,
    ],
    [
      "a cash parent with money of its own and a sub-account",
      [
        ["Income:Pay", "-1000.00"],
        ["Expenses:Food", "300.00"],
        ["Assets:Checking", "200.00"],
        ["Assets:Checking:Vacation", "500.00"],
      ],
      {},
    ],
  ];

  it.each(cases)(
    "To cash minus From cash equals the statement's net change: %s",
    (_name, changes, meta) => {
      const data = diagram(changes, { meta });
      // Savings leaves the hub and a Shortfall enters it.
      const hub = (name: string) =>
        data.links.find((link) => link.target === name || link.source === name)
          ?.exact ?? "0";
      const statement = buildCashFlowStatement({
        intervals: [
          {
            date: "2026-04-30",
            accountChanges: Object.fromEntries(
              changes.map(([account, amount]) => [account, { USD: amount }]),
            ),
          },
        ],
        closingCashAccounts: [],
        primaryCurrency: "USD",
        accountMeta: roleMeta(meta),
      });
      expect(Number(hub(SAVINGS_NODE)) - Number(hub(SHORTFALL_NODE))).toBe(
        Number(statement.netChange.USD ?? 0),
      );
    },
  );
});
