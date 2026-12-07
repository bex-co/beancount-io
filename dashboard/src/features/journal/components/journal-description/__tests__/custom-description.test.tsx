import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DirectiveType, type JournalCustom } from "@/common/types/journal";
import { JournalDescription } from "..";

// w5/1263: a custom directive's values arrive typed (an amount as
// `{number, currency}`, a boolean as a boolean). Joining them as strings wrote
// the amount as "[object Object]" and the boolean as "true".
const goal: JournalCustom = {
  directive_type: DirectiveType.CUSTOM,
  entry_hash: "synthetic-custom",
  date: "2026-08-30",
  type: "goal",
  values: [
    "Assets:Bank:Savings",
    { number: "12000.00", currency: "USD" },
    true,
    3,
    "emergency fund",
  ],
};

const budget: JournalCustom = {
  directive_type: DirectiveType.CUSTOM,
  entry_hash: "synthetic-budget",
  date: "2026-08-30",
  type: "budget",
  values: [
    "Expenses:Food:Restaurant",
    "monthly",
    { number: "600", currency: "USD" },
  ],
};

describe("JournalDescription of a custom directive", () => {
  it("writes each value by its type on the compact line", () => {
    const { container } = render(
      <JournalDescription directive={goal} compact />,
    );
    expect(container.textContent).toBe(
      "goal · Assets:Bank:Savings 12,000.00 USD TRUE 3 emergency fund",
    );
  });

  it("writes them the same way in the comfortable layout", () => {
    const { container } = render(<JournalDescription directive={goal} />);
    expect(container.textContent).toBe(
      "goalAssets:Bank:Savings 12,000.00 USD TRUE 3 emergency fund",
    );
  });

  it("writes FALSE as Beancount does and drops a value of no known shape", () => {
    const { container } = render(
      <JournalDescription
        directive={{
          ...goal,
          values: ["Assets:Bank:Savings", false, { nested: true }, null],
        }}
        compact
      />,
    );
    expect(container.textContent).toBe("goal · Assets:Bank:Savings FALSE");
  });

  it("still shows a budget's account, interval and amount", () => {
    const { container } = render(
      <JournalDescription directive={budget} compact />,
    );
    expect(container.textContent).toBe(
      "Expenses:Food:Restaurant · monthly · 600 USD",
    );
  });
});
