import type { Identity } from "@/server/api/identity";
import { MCP_PROMPTS, renderPrompt } from "../mcp-prompts";

/**
 * w2/144. On business books the hosted close asked the user for a statement of
 * a receivable or a payroll liability, which nobody issues, and reported
 * income, expenses and net only. skills/beancount-close lists those accounts as
 * unverified without asking and adds the figures of
 * references/business-close.md. The queries themselves run on the engine, and
 * their figures are checked, in the ledger package's
 * scripts/served-bql/replay-served-bql.ts.
 */
const identity: Identity = {
  userId: "user-123",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_1",
};

/** The served playbook, line wrapping collapsed. */
const text = renderPrompt(
  MCP_PROMPTS.find((prompt) => prompt.name === "close-month")!,
  { month: "2026-03" },
  identity,
).replace(/\s+/g, " ");

const between = (start: string, end: string): string => {
  const [from, to] = [text.indexOf(start), text.indexOf(end)];
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return text.slice(from, to);
};

const reconcileStep = () => between("2. Reconcile.", "3. Assert.");
const businessSection = () =>
  between("Business section of the report", "End with one line");

describe("close-month on a ledger with business accounts", () => {
  it("asks for no statement of an account nobody issues one for", () => {
    const reconcile = reconcileStep();
    expect(reconcile).toContain(
      "A receivable, payable, collected-tax or payroll-liability account has no statement: do not ask for one, and list it as `unverified (no statement source)`",
    );
    // The one request for a statement comes after them, for the other accounts.
    expect(reconcile.match(/ask the user for the period statement/g)).toEqual([
      "ask the user for the period statement",
    ]);
    expect(reconcile).toContain(
      "For each other active account, ask the user for the period statement",
    );
  });

  it("reports agings, collected tax and payroll owed, and what the owner put in and took out", () => {
    const section = businessSection();
    expect(section).toContain(
      "Aging, once for the receivable accounts with <key> as `invoice` and once for the payable accounts with <key> as `bill`",
    );
    expect(section).toContain("credits were collected and debits remitted");
    expect(section).toContain("withheld or accrued and debits deposited");
    expect(section).toContain(
      "Money the owner put in is a contribution and money taken out is a draw",
    );
  });

  it("takes each figure from a query bounded by the period end, on any engine", () => {
    const section = businessSection();
    expect(section).toContain("Get each from `runBqlQueryStructured`");
    const queries = [...section.matchAll(/`(SELECT [^`]+)`/g)].map(
      ([, query]) => query,
    );
    expect(queries).toHaveLength(3);
    for (const query of queries) {
      expect(query).toContain("date < <day-after>");
      // A ledger service on the 0.24 engine refuses `date - date` (w6/017).
      expect(query).not.toMatch(/(<period-end>|\bdate\)?) - /);
    }
  });

  it("calls the figures booked balances and never tied", () => {
    expect(businessSection()).toContain(
      "booked balances at the period end that no statement checked: say a figure agrees with the ledger, never that it is tied or verified, and leave every account's state as it is",
    );
  });
});

describe("close-month on a ledger with no business account", () => {
  it("asks for nothing new and reports no business section", () => {
    expect(businessSection()).toMatch(
      /^Business section of the report, only when step 1 found business accounts\./,
    );
    const report = between("6. Report.", "7. Commit.");
    expect(report).toContain(
      "If step 1 found business accounts, add the business section described after step 7. If it found none, the report does not mention one.",
    );
    // A card or a loan is an ordinary account: its statement is still asked for.
    expect(between("1. Scope.", "2. Reconcile.")).toContain(
      "A card, a loan, a personal tax account or an opening-balances account is none of these",
    );
  });
});
