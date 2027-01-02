import { space } from "../../../../common/theme/spacing";
import {
  loadScreen,
  type Node,
} from "../../../../common/__tests__/fixtures/render-screen";

// w23-routine/591: an entry's interval had the width its amount left. Beside
// ﷼14,500,000,000.00 it read "Quar" / "terly" at the default size and was gone
// at xxxLarge, where the bin left its column too; at AX2 "$600.00" was enough
// for "Monthl" / "y".
const HERO = { numberOfLines: 1 };
const entry = {
  entry_hash: "h",
  date: "2026-04-13",
  interval: "quarterly",
  amount: "14500000000.00 IRR",
  isCurrent: true,
};
const screen = loadScreen({
  file: "screens/budget-screen/components/budget-history-rows.tsx",
  component: "BudgetHistoryRows",
  modules: {
    "react-native": {
      Alert: {},
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@/common/accessibility": { disclosureAccessibility: () => ({}) },
    "@/common/theme": {
      fontSizes: { sm: 13 },
      fontWeights: { medium: "500" },
      gutter: 16,
      rowMinHeight: 44,
      space,
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/common/theme/spacing": { iconActionSize: 44 },
    "@/common/date-format": {
      formatLedgerDate: (date: string) => date,
      formatLedgerDateShort: (date: string) => date,
    },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: (getStyles: (theme: object) => unknown) => getStyles({}),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/components": { AmountText: "AmountText" },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT: HERO },
    "@/components/whole-words": { WholeWords: "WholeWords" },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-27" },
    "@/screens/transactions-screen/utils/merge-journal-page": {
      journalRowKeys: (rows: object[]) => new Map(rows.map((r) => [r, "h"])),
    },
    "@/screens/budget-screen/hooks/use-delete-budget-entry": {
      useDeleteBudgetEntry: () => ({ deleting: false }),
    },
    "@/screens/budget-screen/selectors/select-budget-write-actions": {
      selectBudgetEntryActions: () => ({ showDelete: true }),
    },
    "@/screens/budget-screen/selectors/budget-labels": {
      historyCountLabel: () => "1 entry",
      intervalLabelKey: () => "Quarterly",
    },
    "@/screens/budget-screen/selectors/budget-selectors": {
      formatBudgetEntryAmount: () => "﷼14,500,000,000.00",
      selectHistoryRows: () => [entry],
    },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/components/inline-error": { InlineError: "InlineError" },
  },
});

function renderedRow(): { entry: Node; bin: Node } {
  const props = { group: { currency: "IRR" }, ledgerId: "qa/budgets" };
  screen.render(props);
  const isRow = (node: Node) => node.props.key === "h";
  if (screen.findAll(isRow).length === 0) {
    screen.find((node) => node.type === "TouchableOpacity").props.onPress();
    screen.render(props);
  }
  const row = screen.find(isRow);
  const [entryView, bin] = row.children as Node[];
  return { entry: entryView!, bin: bin! };
}

describe("a budget's dated entry beside a long amount", () => {
  it("wraps its date, interval and amount, apart from the bin", () => {
    const { entry: view, bin } = renderedRow();
    expect(view.props.style.flexDirection).toBe("row");
    expect(view.props.style.flexWrap).toBe("wrap");
    expect(view.props.style.flex).toBe(1);
    expect(bin.type).toBe("TouchableOpacity");
    expect((view.children as Node[]).map((child) => child.type)).toEqual([
      "Text",
      "WholeWords",
      "AmountText",
    ]);
  });

  it("asks for the interval's longest word, in the style it is drawn in", () => {
    const [date, label, amount] = renderedRow().entry.children as Node[];
    const [interval] = label!.children as Node[];
    expect(label!.props.text).toBe("Quarterly");
    expect(interval!.children).toEqual(["Quarterly"]);
    expect(interval!.props.style).toBe(label!.props.style);
    for (const fixed of ["flex", "flexBasis", "flexGrow", "width"]) {
      expect(interval!.props.style[fixed]).toBe(undefined);
    }
    expect(date!.props.style.width).toBe(96);
    expect(amount!.children).toEqual(["﷼14,500,000,000.00"]);
  });

  // The date stays at the start when a long interval ("Pro Geschäftsquartal" at
  // AX2) takes the next line, so it is the amount that is pushed, not the line.
  it("keeps the amount whole at the end of its line, and the date at the start", () => {
    const { entry: view } = renderedRow();
    const amount = (view.children as Node[])[2]!;
    expect(amount.props.style.marginStart).toBe("auto");
    expect(amount.props.numberOfLines).toBe(1);
    expect(view.props.style.justifyContent).toBe(undefined);
  });
});
