/**
 * w23-routine/373: Home ranks budgets by risk and the Budget screen lists them
 * by account, so every Home row opened Budget at its top, where the budget
 * tapped was often several cards out of sight. A row now carries its budget and
 * the screen scrolls to that card.
 */
import fs from "fs";
import path from "path";
import {
  budgetFocusFromParams,
  budgetFocusIndex,
  budgetRoute,
  budgetScrollLanded,
} from "../budget-focus";
import { groupBudgetEntries } from "../selectors/budget-selectors";
import type { BudgetEntry } from "../selectors/budget-selectors";
import { DirectiveType } from "../../transactions-screen/types";
import { selectBudgetPanelRows } from "../../home-screen/selectors/select-budget-panel";

function budgetEntry(
  account: string,
  number: string,
  currency = "USD",
): BudgetEntry {
  return {
    date: "2026-12-01",
    entry_hash: `${account}-${currency}`,
    directive_type: DirectiveType.CUSTOM,
    type: "budget",
    values: [account, "monthly", { number, currency }],
  };
}

// The note's fixture: Coffee is over, Transport exactly at, Food just under,
// Streaming barely started.
const groups = groupBudgetEntries(
  [
    budgetEntry("Expenses:Food:Coffee", "9.96"),
    budgetEntry("Expenses:Food", "10.04"),
    budgetEntry("Expenses:Transport", "25.00"),
    budgetEntry("Expenses:Entertainment:Streaming", "10.00"),
  ],
  "2026-12-12",
);
const actuals: Record<string, number> = {
  "Expenses:Food:Coffee": 10,
  "Expenses:Food": 10,
  "Expenses:Transport": 25,
  "Expenses:Entertainment:Streaming": 0.03,
};
const homeRows = selectBudgetPanelRows(
  groups.map((group) => ({
    group,
    actual: actuals[group.account],
    periodEnd: "2026-12-31",
  })),
  3,
  "2026-12-12",
);

/** What the Budget screen reads back from the pushed route. */
const landingIndex = (push: ReturnType<typeof budgetRoute>) =>
  budgetFocusIndex(groups, budgetFocusFromParams(push.params ?? {}));

describe("opening Budget from a Home budget row", () => {
  it("lists the two surfaces in different orders, so the top is no answer", () => {
    expect(homeRows.map((row) => row.account)).toEqual([
      "Expenses:Food:Coffee",
      "Expenses:Transport",
      "Expenses:Food",
    ]);
    expect(groups.map((group) => group.account)).toEqual([
      "Expenses:Entertainment:Streaming",
      "Expenses:Food",
      "Expenses:Food:Coffee",
      "Expenses:Transport",
    ]);
  });

  it("pushes the row's account and currency, and nothing else", () => {
    expect(budgetRoute(homeRows[0])).toEqual({
      pathname: "/budget",
      params: { account: "Expenses:Food:Coffee", currency: "USD" },
    });
  });

  it("lands each row on its own card", () => {
    expect(homeRows.map((row) => landingIndex(budgetRoute(row)))).toEqual([
      2, 3, 1,
    ]);
    for (const row of homeRows) {
      const group = groups[landingIndex(budgetRoute(row))];
      expect(`${group.account}::${group.currency}`).toBe(
        `${row.account}::${row.currency}`,
      );
    }
  });

  it("opens See all at the top", () => {
    expect(budgetRoute()).toEqual({ pathname: "/budget" });
    expect(landingIndex(budgetRoute())).toBe(-1);
  });

  it("stays at the top for a budget the list no longer holds", () => {
    expect(
      budgetFocusIndex(groups, {
        account: "Expenses:Food:Tea",
        currency: "USD",
      }),
    ).toBe(-1);
    expect(
      budgetFocusIndex([], { account: "Expenses:Food", currency: "USD" }),
    ).toBe(-1);
  });

  it("tells one account's budgets in two currencies apart", () => {
    const twin = groupBudgetEntries(
      [
        budgetEntry("Expenses:Travel", "500", "USD"),
        budgetEntry("Expenses:Travel", "400", "EUR"),
        budgetEntry("Expenses:Food", "300", "USD"),
      ],
      "2026-12-12",
    );
    expect(twin.map((group) => `${group.account}::${group.currency}`)).toEqual([
      "Expenses:Food::USD",
      "Expenses:Travel::EUR",
      "Expenses:Travel::USD",
    ]);
    const usd = budgetRoute({ account: "Expenses:Travel", currency: "USD" });
    expect(
      budgetFocusIndex(twin, budgetFocusFromParams(usd.params ?? {})),
    ).toBe(2);
    const eur = budgetRoute({ account: "Expenses:Travel", currency: "EUR" });
    expect(
      budgetFocusIndex(twin, budgetFocusFromParams(eur.params ?? {})),
    ).toBe(1);
  });

  it("asks for no budget when the route names only half of one", () => {
    expect(budgetFocusFromParams({ account: "Expenses:Food" })).toBe(null);
    expect(budgetFocusFromParams({ currency: "USD" })).toBe(null);
    expect(budgetFocusFromParams({})).toBe(null);
  });
});

// w23-routine/374: the list's content ends at the furthest card it has
// measured, so a scroll to that card stops short of it unless it is the last.
describe("whether a scroll that reached the card put it at the top", () => {
  it("retries a card that is the furthest measured and not the last", () => {
    // The note's Housing:Rent: the sixth of seven, with cards 0-5 measured.
    expect(budgetScrollLanded(5, 7, 5)).toBe(false);
    expect(budgetScrollLanded(0, 2, 0)).toBe(false);
  });

  it("counts it landed once a card after it is measured", () => {
    expect(budgetScrollLanded(5, 7, 6)).toBe(true);
    // Food:Restaurants and Food:Groceries in the same window.
    expect(budgetScrollLanded(4, 7, 5)).toBe(true);
    expect(budgetScrollLanded(3, 7, 5)).toBe(true);
  });

  it("counts the last card landed: it can only rest at the list's end", () => {
    expect(budgetScrollLanded(6, 7, 6)).toBe(true);
    expect(budgetScrollLanded(0, 1, 0)).toBe(true);
  });
});

describe("the wiring on both screens", () => {
  const read = (...parts: string[]) =>
    fs
      .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
      .replace(/\s+/g, "");

  it("has each Home row push its own budget, and See all push none", () => {
    const card = read("home-screen", "components", "budget-card.tsx");
    expect(card.includes("router.push(budgetRoute(focus));")).toBe(true);
    expect(card.includes("onPress={()=>openBudget(row)}")).toBe(true);
    expect(card.includes("onSeeAll={guest?undefined:openAllBudgets}")).toBe(
      true,
    );
    expect(card.includes("constopenAllBudgets=()=>openBudget();")).toBe(true);
  });

  it("has the Budget list scroll to the card the route names", () => {
    const screen = read("budget-screen", "budget-screen.tsx");
    expect(screen.includes("budgetFocusIndex(")).toBe(true);
    expect(
      screen.includes(
        "useScrollToBudget<BudgetGroup>(focusIndex,groups.length,loaded&&!loading,)",
      ),
    ).toBe(true);
    expect(screen.includes("ref={listRef}")).toBe(true);
    // Each card reports its layout, so a reached card is known to be at the
    // top and is put back there when a card above moves it (w23-routine/374).
    expect(screen.includes("<ViewonLayout={()=>onCardLayout(index)}>")).toBe(
      true,
    );
    // The user taking over ends it: a drag, a status-bar tap, a range change.
    expect(screen.includes("onScrollBeginDrag={release}")).toBe(true);
    expect(screen.includes("onScrollToTop={release}")).toBe(true);
    expect(screen.includes("onChange={changeSpan}")).toBe(true);
    expect(screen.includes("release();setSpan(next);")).toBe(true);
    expect(
      screen.includes("onScrollToIndexFailed={onScrollToIndexFailed}"),
    ).toBe(true);
  });
});
