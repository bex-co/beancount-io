import type { Identity } from "@/server/api/identity";
import { MCP_PROMPTS, renderPrompt } from "../mcp-prompts";

/**
 * A `balance` directive checks one commodity. skills/beancount-close therefore
 * lists a balance for each commodity an account holds and calls the account tied
 * only when every one has its own assertion (w1/670), and
 * skills/beancount-reconcile works in one currency. The hosted prompts said
 * neither, so a USD assertion closed an account whose EUR nobody had compared.
 * The ledger package's scripts/served-bql/replay-served-bql.ts runs the two
 * queries on its engine and checks their rows.
 */
const identity: Identity = {
  userId: "user-123",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_1",
};

/** One numbered step of a served playbook, line wrapping collapsed. */
const step = (prompt: string, title: string, next?: string): string => {
  const text = renderPrompt(
    MCP_PROMPTS.find(({ name }) => name === prompt)!,
    {},
    identity,
  ).replace(/\s+/g, " ");
  const from = text.indexOf(title);
  const to = next === undefined ? text.length : text.indexOf(next);
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return text.slice(from, to);
};

describe("close-month checks each commodity an account holds", () => {
  it("lists the period-end balances per account and commodity, in units", () => {
    const scope = step("close-month", "1. Scope.", "2. Reconcile.");
    expect(scope).toContain(
      "`SELECT account, currency, sum(number) AS balance, max(date) AS last_posting",
    );
    expect(scope).toContain("GROUP BY account, currency HAVING");
    expect(scope).toContain("a brokerage's shares and its cash are two");
  });

  it("calls an account tied only when every commodity has its own assertion", () => {
    const reconcile = step("close-month", "2. Reconcile.", "3. Assert.");
    expect(reconcile).toContain(
      "`tied` only when every commodity step 1 lists for the account has its own passing assertion",
    );
    expect(reconcile).toContain(
      "a USD assertion says nothing about the account's EUR",
    );
    expect(reconcile).toContain("once, however many commodities it holds");
  });

  it("calls an account pinned only when no commodity lacks an assertion", () => {
    const assert = step("close-month", "3. Assert.", "4. Recurring");
    expect(assert).toContain("currency(amount) AS currency");
    expect(assert).toContain("FROM #balances WHERE date >= <day-after>");
    expect(assert).toContain(
      "An account missing one for any commodity is `unpinned` in the report: name the commodity",
    );
  });

  it("reports the unchecked commodities and is not complete with one", () => {
    expect(step("close-month", "6. Report.", "7. Commit.")).toContain(
      "partial accounts with their unchecked commodities",
    );
    expect(step("close-month", "7. Commit.", "Business section")).toContain(
      "only when every active account is tied in every commodity",
    );
  });
});

describe("reconcile-account works in one currency", () => {
  it("fixes the currency first and sets the statement's other lines aside", () => {
    expect(
      step("reconcile-account", "1. Discover.", "2. Normalize."),
    ).toContain("the one currency this run reconciles");
    expect(step("reconcile-account", "3. Match.", "4. Propose.")).toContain(
      "List every statement line in another currency as set aside",
    );
  });

  it("calls only that currency reconciled", () => {
    expect(step("reconcile-account", "5. Verify.")).toContain(
      "name each other commodity the account holds as unchecked",
    );
  });
});
