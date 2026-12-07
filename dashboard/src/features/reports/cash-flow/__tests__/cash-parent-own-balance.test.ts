import { describe, expect, it } from "vitest";
import {
  buildCashFlowDocument,
  sumBalanceRecords,
} from "@/features/reports/export/model";
import { statementToCSV } from "@/features/reports/export/csv";
import { statementToMarkdown } from "@/features/reports/export/markdown";
import {
  buildCashFlowStatement,
  collectCashAccounts,
  toAccountMetaMap,
  type CashAccountSnapshot,
} from "../lib/model";
import { buildCashAccountForest } from "../lib/statement-tree";
import { accountTree } from "../lib/__tests__/fixtures/account-tree";

/**
 * w5/1288: a cash account that has sub-accounts holds money of its own. The
 * balance sheet serves a node for every parent, its own money in `balance`
 * and the rollup in `balanceChildren`, and an empty node for an account that
 * is open but has no postings. These tests build both reads from postings in
 * that shape (`accountTree`), so the closing cash is what the page computes.
 */
type Posting = [date: string, account: string, amount: string, unit?: string];

/** Each account's own money from the postings in a date range. */
function ownMoney(
  postings: readonly Posting[],
  from: string,
  through: string,
): Map<string, Record<string, string>> {
  const own = new Map<string, Record<string, string>>();
  postings
    .filter(([date]) => date >= from && date <= through)
    .forEach(([, account, amount, unit = "USD"]) =>
      own.set(
        account,
        sumBalanceRecords([own.get(account) ?? {}, { [unit]: amount }]),
      ),
    );
  return own;
}

function cashFlow({
  open,
  postings,
  from,
  through,
  meta = [],
}: {
  open: readonly string[];
  postings: readonly Posting[];
  from: string;
  through: string;
  meta?: Array<{ account: string; meta: Record<string, unknown> | null }>;
}) {
  const accountMeta = toAccountMetaMap(meta);
  // The balance sheet's closing trees, and the period's interval totals.
  const closing = ownMoney(postings, "0001-01-01", through);
  const closingCashAccounts: CashAccountSnapshot[] = [
    "Assets",
    "Liabilities",
    "Equity",
  ].flatMap((root) =>
    collectCashAccounts(accountTree(root, closing, open), accountMeta),
  );
  const statement = buildCashFlowStatement({
    intervals: [
      {
        date: through,
        accountChanges: Object.fromEntries(ownMoney(postings, from, through)),
      },
    ],
    closingCashAccounts,
    primaryCurrency: "USD",
    accountMeta,
  });
  return { statement, closingCashAccounts };
}

const listed = (snapshots: CashAccountSnapshot[]) =>
  snapshots.map((snapshot) => [snapshot.account, snapshot.balance]);

// The repro's entries (w5/1288), with shorter account names.
const OPEN = ["Assets:Checking", "Income:Pay", "Expenses:Food"];
const PAY_AND_GROCERIES: Posting[] = [
  ["2026-02-01", "Assets:Checking", "100.00"],
  ["2026-02-01", "Income:Pay", "-100.00"],
  ["2026-03-05", "Assets:Checking", "-30.00"],
  ["2026-03-05", "Expenses:Food", "30.00"],
];
const MARCH = { from: "2026-03-01", through: "2026-03-31" };
const APRIL = { from: "2026-04-01", through: "2026-04-30" };
const VACATION_DEPOSIT: Posting[] = [
  ["2026-04-02", "Assets:Checking:Vacation", "40.00"],
  ["2026-04-02", "Income:Pay", "-40.00"],
];

describe("Cash Flow counts a cash parent's own money (w5/1288)", () => {
  it("reads March as 100.00 → 70.00 without a sub-account (control)", () => {
    const { statement } = cashFlow({
      open: OPEN,
      postings: PAY_AND_GROCERIES,
      ...MARCH,
    });
    expect(statement.opening).toEqual({ USD: "100.00" });
    expect(statement.closing).toEqual({ USD: "70.00" });
    expect(statement.netChange).toEqual({ USD: "-30.00" });
  });

  it("keeps March at 100.00 → 70.00 once an empty sub-account opens", () => {
    const { statement, closingCashAccounts } = cashFlow({
      open: [...OPEN, "Assets:Checking:Vacation"],
      postings: PAY_AND_GROCERIES,
      ...MARCH,
    });
    expect(statement.opening).toEqual({ USD: "100.00" });
    expect(statement.closing).toEqual({ USD: "70.00" });
    expect(statement.netChange).toEqual({ USD: "-30.00" });
    // The account panel lists Checking's own money, and the empty sub-account
    // as a cash account with nothing in it (w5/1267).
    expect(listed(closingCashAccounts)).toEqual([
      ["Assets:Checking", { USD: "70.00" }],
      ["Assets:Checking:Vacation", {}],
    ]);
  });

  it("reads April as 70.00 → 110.00 when both accounts hold money", () => {
    const { statement, closingCashAccounts } = cashFlow({
      open: [...OPEN, "Assets:Checking:Vacation"],
      postings: [...PAY_AND_GROCERIES, ...VACATION_DEPOSIT],
      ...APRIL,
    });
    expect(statement.opening).toEqual({ USD: "70.00" });
    expect(statement.closing).toEqual({ USD: "110.00" });
    expect(statement.netChange).toEqual({ USD: "40.00" });
    expect(
      buildCashAccountForest(closingCashAccounts, "USD").map((node) => [
        node.account,
        node.balance,
      ]),
    ).toEqual([
      ["Assets:Checking", { USD: "70.00" }],
      ["Assets:Checking:Vacation", { USD: "40.00" }],
    ]);
  });

  it("exports April as 70.00 at period start and 110.00 at period end", () => {
    const { statement } = cashFlow({
      open: [...OPEN, "Assets:Checking:Vacation"],
      postings: [...PAY_AND_GROCERIES, ...VACATION_DEPOSIT],
      ...APRIL,
    });
    const document = buildCashFlowDocument({
      title: "Cash Flow",
      statement,
      labels: {
        operating: "Operating Activities",
        investing: "Investing Activities",
        financing: "Financing Activities",
        rounding: "Rounding residual",
        net_change: "Net change in cash & equivalents",
        openingCash: "Cash & equivalents at period start",
        closingCash: "Cash & equivalents at period end",
      },
      reportingEntity: "Example",
      reportingEntitySource: "ledger_title",
      ledgerName: "example",
      primaryCurrency: "USD",
      conversion: "at_cost",
      interval: "monthly",
      filters: { time: "2026-04", account: "", filter: "" },
      reportDates: ["2026-04-30"],
      generatedAt: "2026-05-01T12:00:00.000Z",
    });

    const csvLine = (label: string) =>
      statementToCSV(document)
        .split("\n")
        .find((line) => line.includes(label));
    expect(csvLine("at period start")).toContain("70.00");
    expect(csvLine("at period end")).toContain("110.00");

    const markdownLine = (label: string) =>
      statementToMarkdown(document, { locale: "en", t: (key) => key })
        .split("\n")
        .find((line) => line.includes(label));
    // An identity translator leaves the summary's own label keys.
    expect(markdownLine("reports.export.openingCash")).toContain("70.00");
    expect(markdownLine("reports.export.closingCash")).toContain("110.00");
  });

  it("leaves out a sub-account declared investing and keeps its parent's money", () => {
    // 40.00 moves from Checking (110.00) into a CD declared investing.
    const { statement, closingCashAccounts } = cashFlow({
      open: [...OPEN, "Assets:Checking:CD"],
      postings: [
        ["2026-02-01", "Assets:Checking", "110.00"],
        ["2026-02-01", "Income:Pay", "-110.00"],
        ["2026-03-10", "Assets:Checking", "-40.00"],
        ["2026-03-10", "Assets:Checking:CD", "40.00"],
      ],
      meta: [
        {
          account: "Assets:Checking:CD",
          meta: { "cash-flow-role": "investing" },
        },
      ],
      ...MARCH,
    });
    expect(statement.opening).toEqual({ USD: "110.00" });
    expect(statement.closing).toEqual({ USD: "70.00" });
    expect(listed(closingCashAccounts)).toEqual([
      ["Assets:Checking", { USD: "70.00" }],
    ]);
    expect(
      statement.rows.map((row) => [row.accountPath, row.activity, row.amounts]),
    ).toEqual([["Assets:Checking:CD", "investing", { USD: "-40.00" }]]);
  });

  it("counts a cash sub-account, not the money of its non-cash parent", () => {
    const { statement, closingCashAccounts } = cashFlow({
      open: ["Assets:Broker", "Assets:Broker:Cash", "Income:Pay"],
      postings: [
        ["2026-03-01", "Assets:Broker", "500.00"],
        ["2026-03-01", "Assets:Broker:Cash", "100.00"],
        ["2026-03-01", "Income:Pay", "-600.00"],
      ],
      ...MARCH,
    });
    expect(listed(closingCashAccounts)).toEqual([
      ["Assets:Broker:Cash", { USD: "100.00" }],
    ]);
    expect(statement.closing).toEqual({ USD: "100.00" });
    expect(statement.opening).toEqual({ USD: "0.00" });
  });

  it("counts every level's own money once, per currency", () => {
    const { statement, closingCashAccounts } = cashFlow({
      open: ["Income:Pay"],
      postings: [
        ["2026-03-01", "Assets:Bank", "1.00"],
        ["2026-03-01", "Assets:Bank:Checking", "10.00"],
        ["2026-03-01", "Assets:Bank:Checking:Joint", "100.00"],
        ["2026-03-01", "Assets:Bank:Checking:Joint", "5.00", "EUR"],
        ["2026-03-01", "Income:Pay", "-111.00"],
        ["2026-03-01", "Income:Pay", "-5.00", "EUR"],
      ],
      ...MARCH,
    });
    expect(listed(closingCashAccounts)).toEqual([
      ["Assets:Bank", { USD: "1.00" }],
      ["Assets:Bank:Checking", { USD: "10.00" }],
      ["Assets:Bank:Checking:Joint", { USD: "100.00", EUR: "5.00" }],
    ]);
    expect(statement.closing).toEqual({ USD: "111.00", EUR: "5.00" });
    expect(statement.opening).toEqual({ USD: "0.00", EUR: "0.00" });
  });

  it("counts a declared-cash liability parent's own money and its sub-account", () => {
    const { statement, closingCashAccounts } = cashFlow({
      open: [
        "Liabilities:Overdraft",
        "Liabilities:Overdraft:Card",
        "Expenses:Food",
      ],
      postings: [
        ["2026-03-02", "Liabilities:Overdraft", "-50.00"],
        ["2026-03-02", "Liabilities:Overdraft:Card", "-20.00"],
        ["2026-03-02", "Expenses:Food", "70.00"],
      ],
      meta: [
        {
          account: "Liabilities:Overdraft",
          meta: { "cash-flow-role": "cash" },
        },
      ],
      ...MARCH,
    });
    expect(listed(closingCashAccounts)).toEqual([
      ["Liabilities:Overdraft", { USD: "-50.00" }],
      ["Liabilities:Overdraft:Card", { USD: "-20.00" }],
    ]);
    expect(statement.closing).toEqual({ USD: "-70.00" });
    expect(statement.netChange).toEqual({ USD: "-70.00" });
    expect(statement.opening).toEqual({ USD: "0.00" });
  });

  it("gives a period with no activity its parent's balance, not no data", () => {
    const { statement } = cashFlow({
      open: [...OPEN, "Assets:Checking:Vacation"],
      postings: PAY_AND_GROCERIES,
      from: "2026-05-01",
      through: "2026-05-31",
    });
    expect(statement.rows).toEqual([]);
    expect(statement.closing).toEqual({ USD: "70.00" });
    expect(statement.opening).toEqual({ USD: "70.00" });
  });
});
