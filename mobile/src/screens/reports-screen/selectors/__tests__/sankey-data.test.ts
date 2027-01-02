import fs from "fs";
import path from "path";
import type { AccountNode } from "../../../../components/account-list/select-account-list";
import {
  CASH_FLOW_ID,
  OTHER_EXPENSES_ACCOUNT,
  OTHER_INCOME_ACCOUNT,
  SAVINGS_ID,
  SHORTFALL_ID,
  cashFlowChartSummary,
  categorizeAccount,
  extractAccountAtDepth,
  unlabeledNodeNotes,
  isExcludedAccount,
  pickNumericAmount,
  sankeyColorForRole,
  sankeyLegendRoles,
  sankeyRoleForId,
  sankeySavings,
  sankeyShortfall,
  transformToSankeyData,
  fitSankeyLabel,
  sankeyLabelLines,
  sankeyLabelWidth,
  truncateSankeyLabel,
} from "../sankey-data";
import { isolateLtr } from "../../../../common/bidi";
import { spokenWithNotes } from "../../../../common/number-locale";
import { bg } from "../../../../translations/bg";
import { ca } from "../../../../translations/ca";
import { de } from "../../../../translations/de";
import { en } from "../../../../translations/en";
import { es } from "../../../../translations/es";
import { fa } from "../../../../translations/fa";
import { fr } from "../../../../translations/fr";
import { nl } from "../../../../translations/nl";
import { pt } from "../../../../translations/pt";
import { ru } from "../../../../translations/ru";
import { sk } from "../../../../translations/sk";
import { uk } from "../../../../translations/uk";
import { zh } from "../../../../translations/zh";

function node(
  account: string,
  value: number,
  children: AccountNode[] = [],
): AccountNode {
  const parts = account.split(":");
  return {
    account,
    name: parts[parts.length - 1],
    value,
    children,
  };
}

const labels = {
  otherLabel: "Other",
  cashFlowLabel: "Cash flow",
  savingsLabel: "Savings",
  refundsLabel: "Refunds",
  clawbacksLabel: "Clawbacks",
};

describe("categorizeAccount", () => {
  it("categorizes Income as source and Expenses as operating", () => {
    expect(categorizeAccount("Income:Salary")).toBe("source");
    expect(categorizeAccount("Expenses:Food:Restaurant")).toBe("operating");
  });

  it("excludes Equity and empty names", () => {
    expect(categorizeAccount("Equity:Opening-Balances")).toBe("exclude");
    expect(categorizeAccount("")).toBe("exclude");
  });
});

describe("isExcludedAccount", () => {
  it("excludes cash-equivalent assets", () => {
    expect(isExcludedAccount("Assets:US:BofA:Checking")).toBe(true);
    expect(isExcludedAccount("Assets:Cash")).toBe(true);
  });

  it("keeps investment accounts", () => {
    expect(isExcludedAccount("Assets:Investments:Stocks")).toBe(false);
  });
});

describe("extractAccountAtDepth", () => {
  it("cuts to the requested depth and clamps when the path is shorter", () => {
    expect(extractAccountAtDepth("Income:Salary:Gross", 2)).toBe(
      "Income:Salary",
    );
    expect(extractAccountAtDepth("Income", 2)).toBe("Income");
  });
});

describe("pickNumericAmount", () => {
  it("prefers USD, then the first currency, and inverts when asked", () => {
    expect(pickNumericAmount({ USD: -5000, EUR: 1 }, true)).toBe(5000);
    expect(pickNumericAmount({ EUR: "1500" })).toBe(1500);
    expect(pickNumericAmount(null)).toBe(0);
    expect(pickNumericAmount({ USD: "nope" })).toBe(0);
  });
});

describe("truncateSankeyLabel", () => {
  it("returns the label unchanged when it fits", () => {
    expect(truncateSankeyLabel("Salary", 10)).toBe("Salary");
  });

  it("ellipsis-truncates at maxChars and treats 1 as a bare ellipsis", () => {
    expect(truncateSankeyLabel("Transportation", 10)).toBe("Transport…");
    expect(truncateSankeyLabel("Transportation", 1)).toBe("…");
    expect(truncateSankeyLabel("Transportation", 0)).toBe("");
  });

  it("counts characters as code points, so an astral character is one char and never split", () => {
    // Ten characters (eleven UTF-16 units): fits whole, as `fitSankeyLabel`
    // a few lines below already counts it.
    expect(truncateSankeyLabel("AB😀CDEFGHI", 10)).toBe("AB😀CDEFGHI");
    // The emoji straddles a UTF-16 cut: kept whole, with only the ellipsis cut.
    const cut = truncateSankeyLabel("ABCDEFGH😀IJ", 10);
    expect(cut).toBe("ABCDEFGH😀…");
    expect(cut.isWellFormed()).toBe(true);
  });
});

describe("sankeyRoleForId / sankeyColorForRole", () => {
  const theme = {
    success: "token-success",
    error: "token-error",
    primary: "token-primary",
    information: "token-information",
  };

  it("maps special ids and account prefixes onto theme tokens", () => {
    expect(sankeyColorForRole(sankeyRoleForId(CASH_FLOW_ID), theme)).toBe(
      "token-primary",
    );
    expect(sankeyColorForRole(sankeyRoleForId("Income:Salary"), theme)).toBe(
      "token-success",
    );
    expect(sankeyColorForRole(sankeyRoleForId("Expenses:Food"), theme)).toBe(
      "token-error",
    );
    expect(sankeyColorForRole(sankeyRoleForId(SAVINGS_ID), theme)).toBe(
      "token-information",
    );
    expect(sankeyColorForRole(sankeyRoleForId(SHORTFALL_ID), theme)).toBe(
      "token-information",
    );
    expect(
      sankeyColorForRole(sankeyRoleForId(OTHER_INCOME_ACCOUNT), theme),
    ).toBe("token-success");
    expect(
      sankeyColorForRole(sankeyRoleForId(OTHER_EXPENSES_ACCOUNT), theme),
    ).toBe("token-error");
  });
});

// w23-routine/350: a month with no income listed "Income" beside the only
// green mark it drew, the hub.
describe("sankeyLegendRoles", () => {
  const legend = (income: AccountNode[], expenses: AccountNode[]) =>
    sankeyLegendRoles(
      transformToSankeyData({ income, expenses, ...labels }).nodes,
    );

  it("names no income over a range that has none", () => {
    expect(legend([], [node("Expenses:Food", 10)])).toEqual([
      "operating",
      "savings",
    ]);
  });

  it("names no expenses over a range that has none", () => {
    expect(legend([node("Income:Salary", 5000)], [])).toEqual([
      "source",
      "savings",
    ]);
  });

  it("names all three for a surplus with both sides", () => {
    expect(
      legend([node("Income:Salary", 5000)], [node("Expenses:Rent", 3000)]),
    ).toEqual(["source", "operating", "savings"]);
  });

  it("names no savings when income meets expenses", () => {
    expect(
      legend([node("Income:Salary", 3000)], [node("Expenses:Rent", 3000)]),
    ).toEqual(["source", "operating"]);
  });

  it("names nothing for an empty range", () => {
    expect(legend([], [])).toEqual([]);
  });
});

describe("transformToSankeyData", () => {
  it("returns empty nodes and links for an empty tree", () => {
    const result = transformToSankeyData({
      income: [],
      expenses: [],
      ...labels,
    });
    expect(result.nodes).toEqual([]);
    expect(result.links).toEqual([]);
    expect(result.totalIncome).toBe(0);
    expect(result.totalExpenses).toBe(0);
  });

  it("builds income → hub → expenses + savings when there is a surplus", () => {
    const result = transformToSankeyData({
      income: [node("Income:Salary", 5000), node("Income:Freelance", 1000)],
      expenses: [node("Expenses:Food", 800), node("Expenses:Housing", 2000)],
      ...labels,
    });

    expect(result.totalIncome).toBe(6000);
    expect(result.totalExpenses).toBe(2800);
    expect(result.nodes.map((n) => n.id)).toEqual([
      CASH_FLOW_ID,
      "Income:Salary",
      "Income:Freelance",
      "Expenses:Housing",
      "Expenses:Food",
      SAVINGS_ID,
    ]);

    const intoHub = result.links.filter((l) => l.target === CASH_FLOW_ID);
    expect(intoHub).toEqual([
      { source: "Income:Salary", target: CASH_FLOW_ID, value: 5000 },
      { source: "Income:Freelance", target: CASH_FLOW_ID, value: 1000 },
    ]);
    expect(result.links.find((l) => l.target === SAVINGS_ID)?.value).toBe(3200);
  });

  it("reconciles totals with the input tree and preserves them across rollup", () => {
    const expenses = [
      node("Expenses:Taxes", 4000),
      node("Expenses:Home", 2000),
      node("Expenses:Food", 800),
      node("Expenses:Health", 400),
      node("Expenses:Transport", 300),
      node("Expenses:Vacation", 200),
      node("Expenses:Financial", 100),
    ];
    const income = [node("Income:US", 9000)];
    const result = transformToSankeyData({
      income,
      expenses,
      ...labels,
      topN: 5,
    });

    expect(result.totalIncome).toBe(9000);
    expect(result.totalExpenses).toBe(7800);

    const expenseLinks = result.links.filter(
      (l) =>
        l.target.startsWith("Expenses:") || l.target === OTHER_EXPENSES_ACCOUNT,
    );
    const expenseLinkSum = expenseLinks.reduce((sum, l) => sum + l.value, 0);
    expect(expenseLinkSum).toBe(7800);

    const other = expenseLinks.find((l) => l.target === OTHER_EXPENSES_ACCOUNT);
    expect(other?.value).toBe(300); // Vacation 200 + Financial 100
    expect(expenseLinks.length).toBe(6); // 5 named + Other
  });

  it("never emits a non-positive link, including a refunded category", () => {
    const result = transformToSankeyData({
      income: [node("Income:Salary", 1000), node("Income:Refund", -50)],
      expenses: [node("Expenses:Food", 400), node("Expenses:Rebate", -20)],
      ...labels,
    });

    expect(result.links.every((l) => l.value > 0)).toBe(true);
    // A refunded category flows in as Refunds, clawed-back income out as
    // Clawbacks: no negative ribbon, and every dollar balances (w21/112).
    expect(result.links.map((l) => l.source + "→" + l.target)).toEqual([
      "Income:Salary→cash-flow",
      "cash-flow→Expenses:Food",
      "__refunds__→cash-flow",
      "cash-flow→__clawbacks__",
      "cash-flow→savings",
    ]);
    // Statement totals still include the negatives so they match the cards.
    expect(result.totalIncome).toBe(950);
    expect(result.totalExpenses).toBe(380);
    // Savings is Net Profit (950 − 380), as the bar chart above reports it.
    expect(result.links.find((l) => l.target === SAVINGS_ID)?.value).toBe(570);
  });

  it("matches Net Profit with a refund, and the deficit with a clawback", () => {
    // The note's fixture: salary 900, food 300, a 100 transport refund.
    const refund = transformToSankeyData({
      income: [node("Income:Salary", 900)],
      expenses: [node("Expenses:Food", 300), node("Expenses:Transport", -100)],
      ...labels,
    });
    expect(refund.links.find((l) => l.target === SAVINGS_ID)?.value).toBe(700);
    const clawback = transformToSankeyData({
      income: [node("Income:Salary", -50)],
      expenses: [node("Expenses:Food", 300)],
      ...labels,
    });
    expect(clawback.links.find((l) => l.source === SHORTFALL_ID)?.value).toBe(
      350,
    );
  });

  it("keeps drawn inflows and outflows equal when there is a surplus", () => {
    const result = transformToSankeyData({
      income: [node("Income:Salary", 1000), node("Income:Refund", -50)],
      expenses: [node("Expenses:Food", 400)],
      ...labels,
    });
    const intoHub = result.links
      .filter((l) => l.target === CASH_FLOW_ID)
      .reduce((sum, l) => sum + l.value, 0);
    const outOfHub = result.links
      .filter((l) => l.source === CASH_FLOW_ID)
      .reduce((sum, l) => sum + l.value, 0);
    expect(intoHub).toBe(outOfHub);
  });

  it("aggregates children at the requested depth", () => {
    const result = transformToSankeyData({
      income: [
        node("Income:Salary", 5000, [
          node("Income:Salary:Gross", 4000),
          node("Income:Salary:Bonus", 1000),
        ]),
      ],
      expenses: [
        node("Expenses:Food", 800, [
          node("Expenses:Food:Restaurant", 300),
          node("Expenses:Food:Groceries", 500),
        ]),
      ],
      ...labels,
      depth: 2,
    });

    const ids = result.nodes.map((n) => n.id);
    expect(ids.includes("Income:Salary")).toBe(true);
    expect(ids.includes("Expenses:Food")).toBe(true);
    expect(ids.includes("Income:Salary:Gross")).toBe(false);
  });

  // A loss-making range drew a hub taller than everything feeding it: the
  // shortfall was paid from existing balances and the chart showed nothing
  // for it (w0/034, open_ledger/crypto-example May–Oct 2026).
  it("funds a deficit from savings so the hub's inflow equals its outflow", () => {
    const result = transformToSankeyData({
      income: [node("Income:Salary", 100)],
      expenses: [node("Expenses:Rent", 400)],
      ...labels,
    });
    const ids = result.nodes.map((n) => n.id);
    expect(ids.includes(SAVINGS_ID)).toBe(false);
    const shortfall = result.nodes.find((n) => n.id === SHORTFALL_ID);
    expect(shortfall).toEqual({
      id: SHORTFALL_ID,
      label: "Savings",
      role: "savings",
    });
    const into = result.links.filter((l) => l.target === CASH_FLOW_ID);
    const out = result.links.filter((l) => l.source === CASH_FLOW_ID);
    const sum = (links: { value: number }[]) =>
      links.reduce((total, l) => total + l.value, 0);
    expect(sum(into)).toBe(400);
    expect(sum(out)).toBe(400);
    expect(result.links.find((l) => l.source === SHORTFALL_ID)?.value).toBe(
      300,
    );
  });

  it("draws neither Savings nor a shortfall when income meets expenses", () => {
    const result = transformToSankeyData({
      income: [node("Income:Salary", 400)],
      expenses: [node("Expenses:Rent", 400)],
      ...labels,
    });
    const ids = result.nodes.map((n) => n.id);
    expect(ids.includes(SAVINGS_ID)).toBe(false);
    expect(ids.includes(SHORTFALL_ID)).toBe(false);
  });

  it("names the side of an income and an expense group that share a name", () => {
    // Income:Crypto and Expenses:Crypto both read "Crypto" (w0/034).
    const result = transformToSankeyData({
      income: [node("Income:Crypto", 6517), node("Income:Salary", 900)],
      expenses: [node("Expenses:Crypto", 11427), node("Expenses:Rent", 50)],
      ...labels,
      incomeNodeLabel: (name) => `${name} (income)`,
      expensesNodeLabel: (name) => `${name} (expenses)`,
    });
    const label = (id: string) => result.nodes.find((n) => n.id === id)?.label;
    expect(label("Income:Crypto")).toBe("Crypto (income)");
    expect(label("Expenses:Crypto")).toBe("Crypto (expenses)");
    expect(label("Income:Salary")).toBe("Salary");
    expect(label("Expenses:Rent")).toBe("Rent");
  });

  it("keeps the folded Other rows generic on both sides", () => {
    const many = (root: string) =>
      ["A", "B", "C", "D", "E", "F", "G"].map((name, i) =>
        node(`${root}:${name}${root}`, 100 - i),
      );
    const result = transformToSankeyData({
      income: many("Income"),
      expenses: many("Expenses"),
      ...labels,
      incomeNodeLabel: (name) => `${name} (income)`,
      expensesNodeLabel: (name) => `${name} (expenses)`,
    });
    const label = (id: string) => result.nodes.find((n) => n.id === id)?.label;
    expect(label(OTHER_INCOME_ACCOUNT)).toBe("Other");
    expect(label(OTHER_EXPENSES_ACCOUNT)).toBe("Other");
    expect(label("Income:AIncome")).toBe("AIncome");
  });

  it("skips excluded equity accounts", () => {
    const result = transformToSankeyData({
      income: [
        node("Income:Salary", 1000),
        node("Equity:Opening-Balances", 9999),
      ],
      expenses: [node("Expenses:Food", 200)],
      ...labels,
    });
    expect(result.nodes.some((n) => n.id.startsWith("Equity:"))).toBe(false);
    expect(result.totalIncome).toBe(10999);
  });
});

describe("cashFlowChartSummary", () => {
  // Interpolates the real English copy, so a renamed key or dropped token fails.
  const t = (key: string, params?: Record<string, unknown>) =>
    String((en as unknown as Record<string, string>)[key]).replace(
      /{{(\w+)}}/g,
      (_match, name: string) => String(params?.[name]),
    );
  const flow = (incomeValue: number, expenseValue: number) =>
    transformToSankeyData({
      income: [node("Income:Salary", incomeValue)],
      expenses: [node("Expenses:Rent", expenseValue)],
      ...labels,
    });

  it("formats the totals with the currency and names savings when drawn", () => {
    expect(sankeySavings(flow(5000, 3000))).toBe(2000);
    expect(cashFlowChartSummary(flow(5000, 3000), "USD", t)).toBe(
      "Cash flow from income to expenses. Income $5,000.00, expenses $3,000.00, savings $2,000.00.",
    );
  });

  it("names what a deficit draws from savings", () => {
    expect(sankeySavings(flow(3000, 5000))).toBe(null);
    expect(sankeyShortfall(flow(3000, 5000))).toBe(2000);
    expect(cashFlowChartSummary(flow(3000, 5000), "USD", t)).toBe(
      "Cash flow from income to expenses. Income $3,000.00, expenses $5,000.00, from savings $2,000.00.",
    );
  });

  // w21/931: floats that net to zero read out as "$0.0000000000000018".
  // w21/932: the axis's short form read 222.58 as "$222.6".
  it("reads cents in full", () => {
    expect(cashFlowChartSummary(flow(222.58, 195.71), "USD", t)).toBe(
      "Cash flow from income to expenses. Income $222.58, expenses $195.71, savings $26.87.",
    );
  });

  it("reads sums that net to zero as zero", () => {
    const data = transformToSankeyData({
      income: [
        node("Income:Salary", 10.1),
        node("Income:Bonus", 20.2),
        node("Income:Clawback", -30.3),
      ],
      expenses: [node("Expenses:Food", 50)],
      ...labels,
    });
    const summary = cashFlowChartSummary(data, "USD", t);
    expect(summary.includes("Income $0.00,")).toBe(true);
    expect(/0\.0000/.test(summary)).toBe(false);
    expect(summary.includes("-$0")).toBe(false);
  });

  it("leaves savings out when income exactly meets expenses", () => {
    expect(sankeySavings(flow(5000, 5000))).toBe(null);
    expect(sankeyShortfall(flow(5000, 5000))).toBe(null);
    expect(cashFlowChartSummary(flow(5000, 5000), "USD", t)).toBe(
      "Cash flow from income to expenses. Income $5,000.00, expenses $5,000.00.",
    );
  });

  it("labels a currency without a symbol by its code", () => {
    expect(cashFlowChartSummary(flow(5000, 3000), "MUSD", t)).toBe(
      "Cash flow from income to expenses. Income 5,000.00 MUSD, expenses 3,000.00 MUSD, savings 2,000.00 MUSD.",
    );
  });

  it("is what the chart announces, with the Reports currency passed in", () => {
    const fs = require("fs") as typeof import("fs");
    const path = require("path") as typeof import("path");
    const read = (...parts: string[]) =>
      fs.readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8");
    expect(
      read("components", "cash-flow-sankey.tsx").includes(
        "accessibilityLabel={spokenSummary}",
      ),
    ).toBe(true);
    expect(
      read("components", "cash-flow-sankey.tsx")
        .replace(/\s+/gu, "")
        .includes(
          "spokenWithNotes(cashFlowChartSummary(data,currency,t),unlabeled,locale,)",
        ),
    ).toBe(true);
    expect(
      read("reports-screen.tsx")
        .replace(/\s+/gu, "")
        .includes("expenses={expense.tree}currency={currency}"),
    ).toBe(true);
  });
});

// w21/540: a label cut to one line lost its "(income)" / "(expenses)" suffix, so
// two groups of the same name read alike.
describe("sankeyLabelLines", () => {
  it("gives the name and its suffix a line each", () => {
    expect(sankeyLabelLines("QaInterest (income)")).toEqual([
      "QaInterest",
      "(income)",
    ]);
    expect(sankeyLabelLines("Investments (expenses)")).toEqual([
      "Investmen…",
      "(expenses)",
    ]);
  });

  it("tells the two sides of one name apart", () => {
    expect(sankeyLabelLines("Insurance (income)")).not.toEqual(
      sankeyLabelLines("Insurance (expenses)"),
    );
  });

  it("keeps a plain label on one line, cut as before", () => {
    expect(sankeyLabelLines("Salary")).toEqual(["Salary"]);
    expect(sankeyLabelLines("Transportation")).toEqual(["Transport…"]);
  });

  it("cuts a long localized suffix too", () => {
    expect(sankeyLabelLines("Zinsen (Einnahmen und mehr)")[1]).toBe(
      "(Einnahme…",
    );
  });
});

// w21/541: a flat half cent dropped a BTC ledger's 0.004 Food node and left
// Savings wrong.
describe("transformToSankeyData in a commodity the app has no symbol for", () => {
  const btc = (currency?: string) =>
    transformToSankeyData({
      ...labels,
      income: [node("Income:Salary", 0.05)],
      expenses: [node("Expenses:Rent", 0.02), node("Expenses:Food", 0.004)],
      currency,
    });

  it("keeps a 0.004 node and gives Savings the rest", () => {
    const data = btc("BTC");
    expect(data.nodes.some((n) => n.id === "Expenses:Food")).toBe(true);
    expect(Math.round((sankeySavings(data) ?? 0) * 1e9) / 1e9).toBe(0.026);
  });

  it("draws a month of 0.004 in and 0.003 out", () => {
    const data = transformToSankeyData({
      ...labels,
      income: [node("Income:Salary", 0.004)],
      expenses: [node("Expenses:Food", 0.003)],
      currency: "BTC",
    });
    expect(data.links.length > 0).toBe(true);
  });

  it("still treats half a cent as nothing in a known currency", () => {
    const data = transformToSankeyData({
      ...labels,
      income: [node("Income:Salary", 0.05)],
      expenses: [node("Expenses:Food", 0.004)],
      currency: "USD",
    });
    expect(data.nodes.some((n) => n.id === "Expenses:Food")).toBe(false);
  });

  it("still drops float residue in a commodity", () => {
    const data = transformToSankeyData({
      ...labels,
      income: [node("Income:Salary", 1)],
      expenses: [node("Expenses:Food", 1 + 5.55e-17)],
      currency: "BTC",
    });
    expect(sankeySavings(data)).toBe(null);
  });
});

// w21/610: income only under Income:US:* drew one "US" node while the cards
// listed Hoogle and ETrade, and a refund netted inside the merged expense node.
describe("a side whose accounts share a sub-account", () => {
  const opts = { ...labels };

  it("draws the accounts under it, not the shared sub-account", () => {
    const data = transformToSankeyData({
      ...opts,
      income: [node("Income:US:Hoogle", 9000), node("Income:US:ETrade", 400)],
      expenses: [node("Expenses:P:Rent", 2000), node("Expenses:P:Food", 300)],
    });
    const labelsOf = data.nodes.map((n) => n.label);
    expect(labelsOf.includes("Hoogle")).toBe(true);
    expect(labelsOf.includes("ETrade")).toBe(true);
    expect(labelsOf.includes("Rent")).toBe(true);
    expect(labelsOf.includes("US")).toBe(false);
    expect(labelsOf.includes("P")).toBe(false);
  });

  it("keeps the flat depth for accounts directly under the root", () => {
    const data = transformToSankeyData({
      ...opts,
      income: [node("Income:Salary:Gross", 100), node("Income:Gift", 20)],
      expenses: [node("Expenses:Food:Dining", 50)],
    });
    const labelsOf = data.nodes.map((n) => n.label);
    expect(labelsOf.includes("Salary")).toBe(true);
    expect(labelsOf.includes("Gross")).toBe(false);
  });

  it("keeps the flat depth for a single top-level account", () => {
    const data = transformToSankeyData({
      ...opts,
      income: [node("Income:Salary:Gross", 100)],
      expenses: [node("Expenses:Food", 50)],
    });
    const labelsOf = data.nodes.map((n) => n.label);
    expect(labelsOf.includes("Salary")).toBe(true);
  });
});

// w21/747: w0/034 compared only income names with expense names, so a
// category named like a node the chart adds stood beside it under one label.
describe("a category named like a node the chart adds", () => {
  const sides = {
    ...labels,
    incomeNodeLabel: (name: string) => `${name} (income)`,
    expensesNodeLabel: (name: string) => `${name} (expenses)`,
  };
  const labelsOf = (result: ReturnType<typeof transformToSankeyData>) =>
    result.nodes.map((n) => n.label);

  it("names the side of an Expenses:Savings beside the surplus", () => {
    const result = transformToSankeyData({
      income: [node("Income:Qa:Salary", 3000)],
      expenses: [
        node("Expenses:Qa:Savings", 500),
        node("Expenses:Qa:Rent", 300),
      ],
      ...sides,
    });
    // One income account is drawn at the flat depth, as its parent.
    expect(labelsOf(result)).toEqual([
      "Cash flow",
      "Qa",
      "Savings (expenses)",
      "Rent",
      "Savings",
    ]);
  });

  it("does the same beside the folded Other and the Refunds ribbon", () => {
    const folded = transformToSankeyData({
      income: [node("Income:Salary", 5000)],
      expenses: [
        node("Expenses:Other", 900),
        ...["A", "B", "C", "D", "E", "F", "G"].map((name, i) =>
          node(`Expenses:${name}`, 100 - i),
        ),
      ],
      ...sides,
    });
    const other = labelsOf(folded);
    expect(other.includes("Other (expenses)")).toBe(true);
    expect(other.filter((label) => label === "Other").length).toBe(1);

    const refunded = transformToSankeyData({
      income: [node("Income:Refunds", 50), node("Income:Salary", 1000)],
      expenses: [node("Expenses:Rent", 400), node("Expenses:Travel", -30)],
      ...sides,
    });
    const refunds = labelsOf(refunded);
    expect(refunds.includes("Refunds (income)")).toBe(true);
    expect(refunds.filter((label) => label === "Refunds").length).toBe(1);
  });

  it("leaves a chart whose names collide with nothing as it was", () => {
    const result = transformToSankeyData({
      income: [node("Income:Salary", 3000)],
      expenses: [node("Expenses:Rent", 300)],
      ...sides,
    });
    expect(labelsOf(result)).toEqual([
      "Cash flow",
      "Salary",
      "Rent",
      "Savings",
    ]);
  });
});

// w21/748: zh writes "{{name}}（收入）", full-width and with no space, so the
// label went unsplit and both nodes read "Qa2026102…".
describe("sankeyLabelLines in every language", () => {
  const locales = { bg, ca, de, en, es, fa, fr, nl, pt, ru, sk, uk, zh };

  it("gives each side its own suffix line under the shared name", () => {
    for (const [locale, words] of Object.entries(locales)) {
      const lines = (template: string) =>
        sankeyLabelLines(template.replace("{{name}}", "Qa20261020Interest"));
      const income = lines(words.sankeyIncomeNodeLabel);
      const expenses = lines(words.sankeyExpensesNodeLabel);
      expect([locale, income.length, expenses.length]).toEqual([locale, 2, 2]);
      expect([locale, income[0]]).toEqual([locale, "Qa2026102…"]);
      expect([locale, income[1] === expenses[1]]).toEqual([locale, false]);
    }
  });

  it("splits zh's full-width suffix as it reads", () => {
    expect(sankeyLabelLines("Qa20261020Interest（收入）")).toEqual([
      "Qa2026102…",
      "（收入）",
    ]);
    expect(sankeyLabelLines("Qa20261020Interest（支出）")).toEqual([
      "Qa2026102…",
      "（支出）",
    ]);
  });
});

// w21/749: ten characters were allowed whatever their width, so the income
// column's right-aligned "Qa20261020" ran past the card's left edge.
describe("fitSankeyLabel", () => {
  // CoreText's widths at 12 pt (the chart's `fontSizes.xs`), in points.
  const drawn: [string, number][] = [
    ["Qa20261020", 73.5],
    ["Qa202610…", 67.9],
    ["Groceries", 54.7],
    ["WWWWWWWWWW", 116.1],
    ["Savings", 44.1],
    ["(expenses)", 62.6],
    ["(Einnahme…", 69.3],
    ["(Einnahmen)", 71.3],
    ["(inkomsten)", 67.2],
    ["(приходи)", 58.9],
    ["Investments", 68.5],
    ["Жилье", 39.6],
    ["工资收入", 47.7],
    ["（收入）", 36.0],
  ];

  it("never reads a label narrower than the system font draws it", () => {
    for (const [text, width] of drawn) {
      expect([text, sankeyLabelWidth(text, 12) >= width]).toEqual([text, true]);
    }
  });

  it("cuts a label the column cannot hold, and leaves one it can", () => {
    // The label column (78) less its gap to the node (4). Each cut is the
    // longest CoreText draws within it: "Qa2026102…" is 75.4 pt.
    expect(fitSankeyLabel("Qa20261020", 74, 12)).toBe("Qa202610…");
    expect(fitSankeyLabel("Transportation", 74, 12)).toBe("Transporta…");
    expect(fitSankeyLabel("WWWWWWWWWW", 74, 12)).toBe("WWWWW…");
    expect(fitSankeyLabel("Savings", 74, 12)).toBe("Savings");
    expect(fitSankeyLabel("Groceries", 74, 12)).toBe("Groceries");
  });

  // w21/768: bounded per script, "(expenses)" (62.6 pt) read wider than its
  // column and lost its last letters; ten characters cut "(Einnahmen)".
  it("keeps every language's side suffix whole", () => {
    const locales = { bg, ca, de, en, es, fa, fr, nl, pt, ru, sk, uk, zh };
    for (const [locale, words] of Object.entries(locales)) {
      for (const template of [
        words.sankeyIncomeNodeLabel,
        words.sankeyExpensesNodeLabel,
      ]) {
        const [, suffix] = sankeyLabelLines(
          template.replace("{{name}}", "Savings"),
          Infinity,
        );
        expect([locale, fitSankeyLabel(suffix!, 74, 12)]).toEqual([
          locale,
          suffix,
        ]);
      }
    }
  });

  // w21/774: a category's own name in Cyrillic or Persian is cut only when
  // CoreText draws it wider than the column; ru's Savings is 74.1 pt.
  it("measures Cyrillic and Persian labels as they are drawn", () => {
    const zwnj = "\u200c";
    const persianSavings = `پس${zwnj}انداز`;
    for (const [text, width] of [
      ["Продукты", 58.5],
      ["Зарплата", 55.0],
      [ru.savings, 74.1],
      [uk.savings, 82.5],
      [bg.savings, 75.8],
      [persianSavings, 37.0],
      ["مواد غذایی", 51.2],
    ] as [string, number][]) {
      const read = sankeyLabelWidth(text, 12);
      expect([text, read >= width, read < width * 1.4]).toEqual([
        text,
        true,
        true,
      ]);
    }
    expect(fa.savings).toBe(persianSavings);
    expect(sankeyLabelWidth(zwnj, 12)).toBe(0);
    expect(sankeyLabelWidth("e\u0301", 12)).toBe(sankeyLabelWidth("e", 12));
  });

  it("keeps a Cyrillic or Persian label the column holds", () => {
    expect(fitSankeyLabel("Продукты", 74, 12)).toBe("Продукты");
    expect(fitSankeyLabel("Зарплата", 74, 12)).toBe("Зарплата");
    expect(fitSankeyLabel(fa.savings, 74, 12)).toBe(fa.savings);
    // Each wider than the column, cut to one CoreText draws in it: 70.1,
    // 71.4 and 64.7 pt.
    expect(
      [ru.savings, uk.savings, bg.savings].map((savings) =>
        fitSankeyLabel(savings, 74, 12),
      ),
    ).toEqual(["Сбережен…", "Заощадже…", "Спестява…"]);
  });

  it("is what the chart draws each label line through", () => {
    const chart = fs
      .readFileSync(
        path.join(__dirname, "..", "..", "components", "cash-flow-sankey.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      chart.includes("fitSankeyLabel(text,LABEL_COL-LABEL_GAP,fontSizes.xs)"),
    ).toBe(true);
  });
});

// w21/987: nodes under one line of text got no label, so four of six expense
// categories were unnamed red slivers.
describe("unlabeledNodeNotes", () => {
  const nodes = [
    ["Salary", "income", 6000, 150],
    ["Cash flow", "hub", 6000, 270],
    ["Rent", "expenses", 2000, 68],
    ["Food", "expenses", 600, 20.4],
    ["Transport", "expenses", 250, 8.5],
    ["Health", "expenses", 200, 6.8],
    ["Fun", "expenses", 150, 5.1],
    ["Other", "expenses", 112, 3.8],
    ["Savings", "savings", 2788, 91.4],
  ].map(([label, role, value, height]) => ({
    label: label as string,
    role: role as string,
    value: value as number,
    height: height as number,
  }));

  it("names and values every node too short for a label, not the hub or the tall ones", () => {
    expect(unlabeledNodeNotes(nodes, "USD", 12)).toEqual([
      "Transport $250.00",
      "Health $200.00",
      "Fun $150.00",
      "Other $112.00",
    ]);
  });

  // w23-routine/589: beside a name in Arabic script the "$" moved behind the
  // digits.
  it("isolates the amount alone when asked to, for the drawn line", () => {
    expect(
      unlabeledNodeNotes(
        [{ label: "خدمات-درمانی", role: "expenses", value: 255, height: 4 }],
        "USD",
        12,
        isolateLtr,
      ),
    ).toEqual(["خدمات-درمانی \u2066$255.00\u2069"]);
  });

  it("is empty when every node fits its label, and skips an empty node", () => {
    expect(unlabeledNodeNotes(nodes, "USD", 3)).toEqual([]);
    expect(
      unlabeledNodeNotes(
        [{ label: "Dust", role: "expenses", value: 0, height: 0 }],
        "USD",
        12,
      ),
    ).toEqual([]);
  });
});

// w23-routine/445: every summary already ends in its language's full stop, so
// joining the notes on with ". " read "savings $3,914.00.. Food $366.00",
// Chinese "。. Food", and the last note had no stop of its own.
describe("the Cash flow chart's spoken label (spokenWithNotes)", () => {
  const locales = { bg, ca, de, en, es, fa, fr, nl, pt, ru, sk, uk, zh };
  const catalogT =
    (catalog: Record<string, unknown>) =>
    (key: string, params?: Record<string, unknown>) =>
      String(catalog[key]).replace(/{{(\w+)}}/g, (_match, name: string) =>
        String(params?.[name]),
      );
  const flow = (expenses: number) =>
    transformToSankeyData({
      income: [node("Income:Salary", 8000)],
      expenses: [
        node("Expenses:Rent", expenses - 486),
        node("Expenses:Food", 366),
        node("Expenses:Transport", 120),
      ],
      ...labels,
    });
  const notes = unlabeledNodeNotes(
    [
      { label: "Food", role: "expenses", value: 366, height: 4 },
      { label: "Transport", role: "expenses", value: 120, height: 1.3 },
    ],
    "USD",
    12,
  );
  const spoken = (locale: keyof typeof locales, expenses = 4086) =>
    spokenWithNotes(
      cashFlowChartSummary(
        flow(expenses),
        "USD",
        catalogT(locales[locale] as Record<string, unknown>),
      ),
      notes,
      locale,
    );

  it("ends the notes with the summary's full stop, once", () => {
    expect(spoken("en")).toBe(
      "Cash flow from income to expenses. Income $8,000.00, expenses $4,086.00, savings $3,914.00. Food $366.00, Transport $120.00.",
    );
  });

  it("keeps Chinese punctuation full-width, with no ASCII stop after 。", () => {
    expect(spoken("zh")).toBe(
      "从收入到支出的现金流。收入 $8,000.00，支出 $4,086.00，储蓄 $3,914.00。Food $366.00、Transport $120.00。",
    );
  });

  it("lists Persian notes with the Persian comma", () => {
    expect(spoken("fa").endsWith(" Food $366.00، Transport $120.00.")).toBe(
      true,
    );
  });

  it("doubles no stop in any language, after savings, a shortfall or neither", () => {
    for (const locale of Object.keys(locales) as (keyof typeof locales)[]) {
      for (const expenses of [4086, 8000, 9000]) {
        const label = spoken(locale, expenses);
        const stop = locale === "zh" ? "。" : ".";
        expect([locale, expenses, /\.\.|。\.|\.。|。。/u.test(label)]).toEqual([
          locale,
          expenses,
          false,
        ]);
        expect([
          locale,
          expenses,
          label.endsWith(`Transport $120.00${stop}`),
        ]).toEqual([locale, expenses, true]);
      }
    }
  });

  it("leaves a summary with no notes as it is", () => {
    expect(spokenWithNotes("Summary.", [], "en")).toBe("Summary.");
  });
});
