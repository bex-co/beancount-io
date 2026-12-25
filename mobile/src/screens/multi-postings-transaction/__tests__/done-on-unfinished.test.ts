/**
 * w23-routine/503: Done on an unfinished entry says what is missing, and the
 * form answered the same tap by scrolling to its top: the amount being typed
 * went under the number pad. Runs the real screen with the real hook that
 * holds the form's scroll view.
 */
import path from "path";
import {
  SRC,
  load,
  mount,
  nodes,
  pass,
  react,
  reset,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";

const source = (file: string, modules: Record<string, unknown> = {}) =>
  load(path.join(SRC, file), { react, ...modules }, () => stub);

const openingAccounts = () => ({
  source: "Assets:Cash",
  target: "Expenses:Food",
});

it("Done on an unfinished entry says why and leaves the form where it is", async () => {
  reset();
  const shown: unknown[] = [];
  const spoken: string[] = [];
  const native = {
    AccessibilityInfo: {
      announceForAccessibility: (message: string) => spoken.push(message),
    },
    Platform: { OS: "ios" },
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    ScrollView: "ScrollView",
    useWindowDimensions: () => ({ fontScale: 1 }),
  };
  const { MultiPostingsTransactionScreen } = source(
    "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    {
      react: { ...react, memo: (component: unknown) => component },
      "react-native": native,
      "expo-router": {
        Stack: { Screen: "Header" },
        useIsFocused: () => true,
        useRouter: () => stub,
      },
      "@/screens/multi-postings-transaction/hooks/use-opening-accounts": {
        useOpeningAccounts: () => openingAccounts,
      },
      "./postings-utils": require("../postings-utils"),
      "./draft-dirty": require("../draft-dirty"),
      "@/common/single-flight": require("../../../common/single-flight"),
      "@/common/theme/spacing": require("../../../common/theme/spacing"),
      "@/common/format-util": require("../../../common/format-util"),
      "@/common/number-utils": { formatMoneyWithCurrency: String },
      "@/common/currency-util": {
        currencyMinorUnits: () => 2,
        ledgerPrimaryCurrency: () => "USD",
      },
      "@/common/hooks/use-focused-field-in-view": source(
        "common/hooks/use-focused-field-in-view.ts",
        { "react-native": native },
      ),
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () => ({
          data: { currencies: ["USD"] },
          assets: ["Assets:Cash"],
          expenses: ["Expenses:Food"],
          currencies: ["USD"],
          loading: false,
        }),
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDatesState: () => ({
          closeDates: new Map(),
          settled: true,
        }),
      },
      "@/screens/receipt-capture-screen/receipt-utils": {
        prefilledCurrency: () => ({ currency: "USD", unread: false }),
      },
      "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
      "@/common/hooks": {
        useThemeStyle: () => ({}),
        useToast: () => ({ showToast: (toast: unknown) => shown.push(toast) }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
    },
  );

  // The form, out of the guard that waits for a ledger.
  const Form = MultiPostingsTransactionScreen().children[0].type;
  let tree: any;
  mount(() => {
    tree = Form();
  });
  await pass(0);
  const [header] = nodes(tree, "Header");
  await header.props.options.headerRight().props.onPress();

  expect(shown).toEqual([
    { message: "multiPostingsZeroAmount", type: "error" },
  ]);
  expect(spoken).toEqual(["multiPostingsZeroAmount"]);
  const forms = nodes(tree, "ScrollView");
  expect(forms.map((form) => form.props.scrollsToTop)).toEqual([false]);
});
