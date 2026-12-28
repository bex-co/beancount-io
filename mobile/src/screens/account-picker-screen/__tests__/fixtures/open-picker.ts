import { loadScreen } from "../../../../common/__tests__/fixtures/render-screen";
import { closeDatesOf } from "../../../../common/account-close-dates";
import type { AccountUsage } from "../../../../common/account-frecency";
import type { RootNames } from "../../../../common/account-root";

interface PickerOptions {
  accounts: readonly string[];
  /** The route's parameters, as `pushAccountPicker` sends them. */
  params: Record<string, string>;
  canWrite?: boolean;
  /** When the ledger opens and closes its accounts; open throughout if absent. */
  directives?: Parameters<typeof closeDatesOf>[0];
  roots?: RootNames;
  usage?: AccountUsage;
  /** What `router.push` receives. */
  onPush?: (route: { pathname: string; params: object }) => void;
}

/** The account picker's own screen over a made-up ledger. */
export function openPicker({
  accounts,
  params,
  canWrite = true,
  directives,
  roots = {},
  usage = {},
  onPush = () => undefined,
}: PickerOptions) {
  const screen = loadScreen({
    file: "screens/account-picker-screen/account-picker-screen.tsx",
    component: "AccountPickerScreenComponent",
    real: [
      "./create-account-prefill",
      "./picker-sections",
      "./push-account-picker",
      "@/common/account-close-dates",
      "@/common/account-root",
      "@/common/account-util",
      "@/common/clean-free-text",
      "@/common/format-util",
      "@/common/globalFnFactory",
      "@/common/ledger-meta-utils",
      "@/screens/open-account-screen/push-open-account",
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
      "expo-router": { useRouter: () => ({ push: onPush }) },
      "@/common/date-format": { formatLedgerDate: (date: string) => date },
      "@/common/hooks/use-ledger-access": {
        useLedgerAccess: () => ({ canWrite, loading: false }),
      },
      "@/common/hooks/use-ledger-read-context": {
        useLedgerReadContext: () => ({
          assets: accounts,
          expenses: accounts,
          loading: false,
          data: {},
        }),
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => closeDatesOf(directives),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => roots,
      },
      "@/common/hooks/use-route-params": { useRouteParams: () => params },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, values: { name?: string; date?: string } = {}) =>
            [key, values.name, values.date].filter(Boolean).join(" "),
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
      "@/common/vars": {
        accountUsageVar: () => ({}),
        recordAccountUsage: () => undefined,
      },
      "@/common/account-frecency": { usageFor: () => usage },
      "@/components": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "alice/books",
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
  const createRowIn = (part: unknown) =>
    screen.findAll(
      (el) => el.props.testID === "account-picker-create-row",
      part,
    )[0];
  return {
    type: (text: string) => {
      search().onChangeText(text);
      screen.render();
    },
    chip: (root: string) => {
      screen.find((el) => el.props.options).props.onChange(root);
      screen.render();
    },
    value: () => search().value as string,
    rows: () =>
      (list().sections as { data: string[] }[]).flatMap(({ data }) => data),
    /** Whether a row under the results offers to create the account. */
    offersCreate: () => createRowIn(list().ListFooterComponent) !== undefined,
    /** What is said under the results. */
    footer: () =>
      screen
        .findAll((el) => el.type === "Text", list().ListFooterComponent)
        .map((el) => el.children.join("")),
    /** What the list says when it has no rows, and the row below, if any. */
    empty: () => {
      const part = list().ListEmptyComponent;
      const [text] = screen.findAll(
        (el) => el.props.testID === "account-picker-empty-text",
        part,
      );
      const row = createRowIn(part);
      return {
        says: text?.children.join(""),
        row: row?.props.accessibilityLabel as string | undefined,
        rowLines: screen.findAll((el) => el.type === "Text", row)[0]?.props
          .numberOfLines as number | undefined,
        press: () => row?.props.onPress(),
      };
    },
  };
}
