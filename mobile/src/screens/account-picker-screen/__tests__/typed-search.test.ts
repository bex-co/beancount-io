import { loadScreen } from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/507: the picker compared the text of its search field as the
// Pinyin keyboard shows it, with U+2006 inside a word until Return. `ren t` was
// two words, neither of them a whole name, so an account used more often came
// before the one typed. The field must still keep that text: a changed value
// ends the word.
const ACCOUNTS = [
  "Assets:Cash",
  "Expenses:Food:Coffee",
  "Expenses:Rent",
  "Expenses:Rental-Car",
];

function openPicker() {
  const now = Date.now();
  const screen = loadScreen({
    file: "screens/account-picker-screen/account-picker-screen.tsx",
    component: "AccountPickerScreenComponent",
    real: [
      "./create-account-prefill",
      "./picker-sections",
      "./push-account-picker",
      "@/common/account-close-dates",
      "@/common/account-util",
      "@/common/clean-free-text",
      "@/common/format-util",
      "@/common/ledger-meta-utils",
    ],
    modules: {
      "react-native": {
        Platform: { OS: "ios" },
        SectionList: "SectionList",
        StyleSheet: {
          create: (styles: unknown) => styles,
          flatten: (style: unknown) => style,
          hairlineWidth: 1,
        },
        Text: "Text",
        TouchableOpacity: "TouchableOpacity",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ bottom: 0 }),
      },
      "@/common/hooks/use-ledger-access": {
        useLedgerAccess: () => ({ canWrite: true, loading: false }),
      },
      "@/common/hooks/use-ledger-read-context": {
        useLedgerReadContext: () => ({
          assets: ACCOUNTS,
          expenses: ACCOUNTS,
          loading: false,
          data: {},
        }),
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => new Map(),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/common/hooks/use-route-params": {
        useRouteParams: () => ({ type: "expenses", entryDate: "2026-12-24" }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, values?: { name?: string }) =>
            values?.name === undefined ? key : `${key} ${values.name}`,
          locale: "en",
        }),
      },
      "@/common/theme": {
        fontSizes: {},
        fontWeights: {},
        gutter: 16,
        space: {},
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/guest/guest-context": { useGuest: () => null },
      "@/common/vars": { accountUsageVar: () => ({}) },
      "@/common/account-frecency": {
        usageFor: () => ({
          "Expenses:Rental-Car": { count: 50, lastUsedAt: now },
        }),
      },
      "@/components/search-bar": {
        SearchBar: "SearchBar",
        searchFieldHeight: () => 40,
      },
    },
  });
  screen.render();
  const search = () => screen.find((el) => el.type === "SearchBar").props;
  const list = () => screen.find((el) => el.type === "SectionList").props;
  return {
    type: (text: string) => {
      search().onChangeText(text);
      screen.render();
    },
    value: () => search().value as string,
    rows: () => {
      const [section] = list().sections as { data: string[] }[];
      return section ? [...section.data] : [];
    },
    /** Whether a row under the results offers to create the account. */
    offersCreate: () =>
      screen.findAll(
        (el) => el.props.testID === "account-picker-create-row",
        list().ListFooterComponent,
      ).length > 0,
  };
}

describe("a search typed on the Pinyin keyboard in the account picker", () => {
  it("puts the account named exactly first, before Return as after it", () => {
    for (const typed of ["ren\u2006t", "rent"]) {
      const picker = openPicker();
      picker.type(typed);
      expect(picker.value()).toBe(typed);
      expect(picker.rows()).toEqual(["Expenses:Rent", "Expenses:Rental-Car"]);
    }
  });

  it("does not offer to create an account the ledger has", () => {
    const picker = openPicker();
    picker.type("Expenses:Food:cof\u2006fee");
    expect(picker.rows()).toEqual(["Expenses:Food:Coffee"]);
    expect(picker.offersCreate()).toBe(false);
    picker.type("Expenses:Food:cof\u2006fe");
    expect(picker.offersCreate()).toBe(true);
  });
});
