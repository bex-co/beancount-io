import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/507: under "Other…" the letters typed on the Pinyin keyboard hold
// U+2006 between them until Return, so `gbp` was called wrong and Done stayed
// off. Both screens now read the code without it, and the dialog still never
// gives the field another text than the one typed, which would end the word.
const reactNative = {
  Platform: { OS: "ios" },
  StyleSheet: {
    absoluteFill: {},
    create: (styles: unknown) => styles,
    hairlineWidth: 1,
  },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  TouchableOpacity: "TouchableOpacity",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1 }),
};
const translations = {
  useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
};

const FORMS = [
  {
    name: "Open Account",
    file: "screens/open-account-screen/open-account-screen.tsx",
    component: "OpenAccountScreenComponent",
    real: ["./account-name", "./open-date", "@/common/format-util"],
    modules: {},
  },
  {
    name: "Add Budget",
    file: "screens/add-budget-screen/add-budget-screen.tsx",
    component: "AddBudgetScreenImpl",
    real: [
      "./currency-options",
      "./interval-choice",
      "./update-date",
      "./amount-placeholder",
      "@/common/format-util",
      "@/screens/open-account-screen/account-name",
      "@/screens/budget-screen/build-budget-entry",
      "@/screens/budget-screen/selectors/budget-labels",
    ],
    modules: {
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "ledger-1",
      },
      "@/common/account-currencies": { refusesCurrency: () => false },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => ({ openedOn: new Map() }),
      },
      "@/common/account-close-dates": {
        closedBeforeDate: () => undefined,
        datesOn: () => ({}),
      },
      "@/common/hooks/use-account-open-currencies": {
        useAccountOpenCurrencies: () => new Map(),
      },
      "@/components/account-list/held-currencies": {
        accountOnlyCurrency: () => undefined,
        heldCurrenciesOf: () => new Map(),
      },
      "@/screens/accounts-screen/hooks/use-trial-balance": {
        useTrialBalance: () => ({ data: undefined }),
      },
      "@/screens/budget-screen/hooks/use-budget-groups": {
        useBudgetGroups: () => ({ groups: [] }),
      },
      "@/generated-graphql/graphql": {
        useLedgerFiscalYearEndQuery: () => ({ data: undefined }),
      },
    },
  },
] as const;

/** The real form with its real "Other…" dialog open. */
function openDialog(options: (typeof FORMS)[number]) {
  const form = loadScreen({
    file: options.file,
    component: options.component,
    real: options.real,
    modules: {
      "react-native": reactNative,
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({}),
      },
      "@/common/hooks/use-single-entry-write": {
        useSingleEntryWrite: () => ({ loading: false }),
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () => ({
          data: { accounts: [], currencies: ["USD"], options: {} },
          currencies: ["USD"],
          loading: false,
        }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
      "@/common/hooks/use-translations": translations,
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/common/bidi": { isolateAccountPath: (name: string) => name },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
        trailingInputTextAlign: () => "right",
      },
      "@/components/picker": { Picker: "Picker" },
      "@/components/text-input-modal": { TextInputModal: "TextInputModal" },
      ...options.modules,
    },
  });
  const inForm = (type: string) => {
    form.render();
    return form.find((el) => el.type === type).props;
  };
  // The Currency row opens the picker, whose "Other…" opens the dialog.
  form.render();
  const other = "__other_currency__";
  inForm("Picker").onSelect({ value: other });

  const dialog = loadScreen({
    file: "components/text-input-modal/index.tsx",
    component: "TextInputModal",
    modules: {
      "react-native": { ...reactNative, Modal: "Modal" },
      "@/common/hooks/use-translations": translations,
      "@/components/inline-error": { InlineError: "InlineError" },
    },
  });
  const render = () => dialog.render(inForm("TextInputModal"));
  const field = () => dialog.find((el) => el.type === "TextInput").props;
  const done = (): Node =>
    dialog
      .findAll((el) => el.type === "TouchableOpacity")
      .find((el) => (el.children[0] as Node).children[0] === "done")!;
  render();
  return {
    type: (text: string) => {
      field().onChangeText(text);
      render();
    },
    value: () => field().value as string,
    errors: () =>
      dialog
        .findAll((el) => el.type === "InlineError")
        .map((el) => el.props.message as string),
    canConfirm: () => done().props.disabled === false,
    confirm: () => done().props.onPress(),
    isOpen: () => inForm("TextInputModal").visible as boolean,
    /** The currencies the form's picker offers now. */
    offered: () =>
      (inForm("Picker").items as { value: string }[]).map((item) => item.value),
  };
}

for (const form of FORMS) {
  describe(`a code typed under "Other…" in ${form.name}`, () => {
    it("is taken before Return on the Pinyin keyboard", () => {
      const dialog = openDialog(form);
      for (const text of ["g", "g\u2006b", "g\u2006b\u2006p"]) {
        dialog.type(text);
        expect(dialog.value()).toBe(text);
        expect(dialog.errors()).toEqual([]);
        expect(dialog.canConfirm()).toBe(true);
      }
      dialog.confirm();
      expect(dialog.isOpen()).toBe(false);
      expect(dialog.offered().includes("GBP")).toBe(true);
    });

    it("is still refused with an ordinary space in it", () => {
      const dialog = openDialog(form);
      dialog.type("G BP");
      expect(dialog.errors()).toEqual(["openAccountCurrencyInvalid"]);
      expect(dialog.canConfirm()).toBe(false);
      dialog.confirm();
      expect(dialog.isOpen()).toBe(true);
    });
  });
}
