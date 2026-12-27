import { brokenLabels } from "../../../common/__tests__/fixtures/account-text";
import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { prefersStackedLayout } from "../../../common/theme/dynamic-type";
import { en } from "../../../translations/en";
import type { AccountNode } from "@/components/account-list/select-account-list";

// w23-routine/444: on Reports a breakdown row with no subaccounts was a plain
// View, so VoiceOver stopped on its name, its amount and a bare "88%" in turn,
// while the expandable row beside it read "Food, $366.00, 9% of spending" as
// one element. Every row, top or nested, expandable or not, is now one stop.

const t = (key: string, params?: Record<string, unknown>) =>
  String((en as unknown as Record<string, string>)[key]).replace(
    /{{(\w+)}}/g,
    (_match, name: string) => String(params?.[name]),
  );

let fontScale = 1;

const breakdown = loadScreen({
  file: "screens/reports-screen/components/category-breakdown.tsx",
  component: "CategoryBreakdown",
  real: ["@/common/number-utils", "../selectors/select-breakdown-rows"],
  modules: {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@/common/accessibility": {
      disclosureAccessibility: (expanded: boolean, translate: typeof t) => ({
        accessibilityState: { expanded },
        accessibilityHint: translate(
          expanded ? "a11yTapToCollapse" : "a11yTapToExpand",
        ),
      }),
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
    "@/common/hooks/use-translations": { useTranslations: () => ({ t }) },
    "@/common/theme": {
      fontSizes: {},
      fontWeights: {},
      gutter: 16,
      prefersStackedLayout,
      rowMinHeight: 44,
      rowPaddingVertical: 8,
      sectionHeaderPaddingVertical: 8,
      space: {},
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      directionalIcon: (name: string) => name,
    },
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT: {} },
  },
});

const node = (
  account: string,
  name: string,
  value: number,
  children: AccountNode[] = [],
): AccountNode => ({ account, name, value, children });

// The QA ledger's 6M Expenses card: a leaf, an expandable row, a leaf.
const RENT = node("Expenses:Housing:Rent", "Housing:Rent", 3600);
const FOOD = node("Expenses:Food", "Food", 366, [
  node("Expenses:Food:Groceries", "Groceries", 300),
  node("Expenses:Food:Dining", "Dining", 66, [
    node("Expenses:Food:Dining:Restaurants", "Restaurants", 66),
  ]),
]);
const TRANSPORT = node("Expenses:Transport", "Transport", 120);

const textOf = (el: Node): string =>
  el.children
    .map((child) => (typeof child === "string" ? child : textOf(child as Node)))
    .join("");

/**
 * What VoiceOver stops on, in order: an accessible element (a touchable, or a
 * View marked `accessible`) is one stop read "label, value" and hides what it
 * holds; otherwise every Text with something to say is a stop of its own.
 */
function stops(tree: unknown): string[] {
  const found: string[] = [];
  const walk = (child: unknown) => {
    if (!child || typeof child !== "object") return;
    if (Array.isArray(child)) {
      child.forEach(walk);
      return;
    }
    const el = child as Node;
    if (el.type === "TouchableOpacity" || el.props.accessible === true) {
      found.push(
        [el.props.accessibilityLabel, el.props.accessibilityValue?.text]
          .filter(Boolean)
          .join(", "),
      );
      return;
    }
    if (el.type === "Text" || el.type === "AmountText") {
      const spoken = el.props.accessibilityLabel ?? textOf(el);
      if (spoken) found.push(spoken);
      return;
    }
    el.children.forEach(walk);
  };
  walk(tree);
  return found;
}

const row = (account: string) =>
  breakdown.find((el) => el.props.testID === `category-row-${account}`);

function renderExpenses(items: AccountNode[] = [RENT, FOOD, TRANSPORT]) {
  return breakdown.render({
    label: "Expenses",
    total: items.reduce((sum, item) => sum + item.value, 0),
    items,
    currency: "USD",
    tone: () => "red",
    emptyMessage: "No expenses in this period",
    shareOf: "spending",
  });
}

describe("Reports' breakdown rows (w23-routine/444)", () => {
  afterEach(() => {
    fontScale = 1;
  });

  it("read a row without subaccounts as one element, as an expandable row reads", () => {
    for (const scale of [1, 2]) {
      fontScale = scale;
      expect([scale, stops(renderExpenses())]).toEqual([
        scale,
        [
          "Expenses",
          "$4,086.00",
          "Housing:Rent, $3,600.00, 88% of spending",
          "Food, $366.00, 9% of spending",
          "Transport, $120.00, 3% of spending",
        ],
      ]);
      expect(brokenLabels(renderExpenses())).toEqual([]);
    }
  });

  it("give the leaf no role, hint or disclosure state, and keep the expandable row's", () => {
    renderExpenses();
    const rent = row("Expenses:Housing:Rent");
    expect(rent.type).toBe("View");
    expect(rent.props.accessible).toBe(true);
    expect(rent.props.accessibilityRole).toBe(undefined);
    expect(rent.props.accessibilityHint).toBe(undefined);
    expect(rent.props.accessibilityState).toBe(undefined);

    const food = row("Expenses:Food");
    expect(food.type).toBe("TouchableOpacity");
    expect(food.props.accessibilityRole).toBe("button");
    expect(food.props.accessibilityHint).toBe(en.a11yTapToExpand);
    expect(food.props.accessibilityState).toEqual({ expanded: false });
  });

  it("say what an Income row's share is of", () => {
    const tree = breakdown.render({
      label: "Income",
      total: 8000,
      items: [node("Income:Salary", "Salary", 8000)],
      currency: "USD",
      tone: () => "green",
      emptyMessage: "No income in this period",
      shareOf: "earnings",
    });
    expect(stops(tree)).toEqual([
      "Income",
      "$8,000.00",
      "Salary, $8,000.00, 100% of earnings",
    ]);
  });

  it("read an expanded category's children as one element each", () => {
    for (const scale of [1, 2]) {
      fontScale = scale;
      renderExpenses();
      row("Expenses:Food").props.onPress();
      const tree = renderExpenses();
      expect([scale, stops(tree)]).toEqual([
        scale,
        [
          "Expenses",
          "$4,086.00",
          "Housing:Rent, $3,600.00, 88% of spending",
          "Food, $366.00, 9% of spending",
          "Groceries, $300.00",
          "Dining, $66.00",
          "Transport, $120.00, 3% of spending",
        ],
      ]);
      const groceries = row("Expenses:Food:Groceries");
      expect(groceries.props.accessible).toBe(true);
      expect(groceries.props.accessibilityRole).toBe(undefined);
      expect(groceries.props.accessibilityHint).toBe(undefined);
      // Collapse again for the next size.
      row("Expenses:Food").props.onPress();
    }
  });

  it("read a net-refunded leaf's amount alone, with no share", () => {
    renderExpenses([
      node("Expenses:Food", "Food", 100),
      node("Expenses:Electronics", "Electronics", -20),
    ]);
    const refunded = row("Expenses:Electronics");
    const drawn = breakdown.find((el) => el.type === "AmountText", refunded);
    expect(refunded.props.accessible).toBe(true);
    expect(refunded.props.accessibilityLabel).toBe("Electronics");
    expect(refunded.props.accessibilityValue.text).toBe(textOf(drawn));
    expect(textOf(drawn)).toBe("-$20.00");
  });
});
