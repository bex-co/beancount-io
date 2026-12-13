import {
  heldWrite,
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/402: Add Budget took edits while Done's write was on its way and
// closed over them when the write it had already sent landed. Every field now
// holds still until the write settles, and a failed write frees them again.
function openForm() {
  const write = heldWrite<{ ok: boolean; message?: string }>();
  const guard: { writing?: boolean } = {};
  let pick: ((account: string) => void) | undefined;
  const screen = loadScreen({
    file: "screens/add-budget-screen/add-budget-screen.tsx",
    component: "AddBudgetScreenImpl",
    expand: ["FormRow"],
    real: [
      "./currency-options",
      "./interval-choice",
      "./update-date",
      "./amount-placeholder",
      "@/common/draft-dirty",
      "@/common/format-util",
      "@/screens/open-account-screen/account-name",
      "@/screens/budget-screen/build-budget-entry",
      "@/screens/budget-screen/selectors/budget-labels",
    ],
    modules: {
      "react-native": {
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Text: "Text",
        TextInput: "TextInput",
        TouchableOpacity: "TouchableOpacity",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({
          back: () => undefined,
          canGoBack: () => true,
          replace: () => undefined,
        }),
      },
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard: (
          _dirty: boolean,
          _leavingSaved: unknown,
          writing: boolean,
        ) => {
          guard.writing = writing;
        },
      },
      "@/common/hooks/use-single-entry-write": {
        useSingleEntryWrite: () => ({
          writeEntry: write.run,
          loading: write.writing,
        }),
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () => ({
          data: {
            currencies: ["USD"],
            options: { name_income: "Income" },
          },
          currencies: ["USD"],
          loading: false,
          error: undefined,
        }),
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "ledger-1",
      },
      "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
        trailingInputTextAlign: () => "right",
      },
      "@/common/bidi": { isolateAccountPath: (name: string) => name },
      "@/components/inline-error": { InlineError: "InlineError" },
      "@/screens/account-picker-screen/push-account-picker": {
        pushAccountPicker: (
          _router: unknown,
          options: { onSelect: (account: string) => void },
        ) => {
          pick = options.onSelect;
        },
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => ({ openedOn: new Map() }),
      },
      "@/common/account-close-dates": { closedBeforeDate: () => undefined },
      "@/common/hooks/use-account-open-currencies": {
        useAccountOpenCurrencies: () => new Map(),
      },
      "@/common/account-currencies": { refusesCurrency: () => false },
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
  });
  screen.render();

  const row = (label: string) =>
    screen.find(
      (el) =>
        el.type === "TouchableOpacity" && el.props.accessibilityLabel === label,
    );
  const amount = () =>
    screen.find((el) => el.props.testID === "add-budget-amount-input");
  const done = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();

  return {
    write,
    guard,
    render: screen.render,
    findAll: screen.findAll,
    pickAccount: (account: string) => {
      row("account").props.onPress();
      pick?.(account);
      screen.render();
    },
    typeAmount: (text: string) => {
      amount().props.onChangeText(text);
      screen.render();
    },
    pressDone: () => done().props.onPress() as Promise<void>,
    doneLabel: () => (done().children[0] as Node).children,
    /** Whether each field refuses edits: date, account, interval, amount, currency. */
    held: () => [
      row("date").props.disabled,
      row("account").props.disabled,
      row("budgetInterval").props.disabled,
      amount().props.editable === false,
      row("currency").props.disabled,
    ],
  };
}

describe("Add Budget while Done's write is on its way", () => {
  it("takes edits before Done", () => {
    const form = openForm();
    form.pickAccount("Expenses:Food");
    form.typeAmount("50");
    expect(form.held()).toEqual([false, false, false, false, false]);
    expect(form.doneLabel()).toEqual(["done"]);
  });

  it("holds every field still until the write settles", async () => {
    const form = openForm();
    form.pickAccount("Expenses:Food");
    form.typeAmount("50");
    const saving = form.pressDone();
    form.render();
    expect(form.guard.writing).toBe(true);
    expect(form.held()).toEqual([true, true, true, true, true]);
    // w23-routine/403: the header said "Done" in grey, as on a form that
    // cannot be sent, while Back waited; it says the budget is being saved.
    expect(form.doneLabel()).toEqual(["saving"]);

    form.write.settle({ ok: false, message: "Refused" });
    await saving;
    form.render();
    expect(form.held()).toEqual([false, false, false, false, false]);
    expect(form.doneLabel()).toEqual(["done"]);
    expect(
      form
        .findAll((el) => el.type === "InlineError")
        .map((el) => el.props.message),
    ).toEqual(["Refused"]);
  });
});
