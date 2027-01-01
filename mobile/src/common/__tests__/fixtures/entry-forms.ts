import fs from "fs";
import path from "path";
import vm from "vm";
import { I18n } from "i18n-js";
import ts from "typescript";
import { en } from "../../../translations/en";
import { loadScreen, type Node } from "./render-screen";
import { requestIdLedger } from "./request-id-ledger";

const SRC = path.join(__dirname, "..", "..", "..");
const LEDGER = "alice/books";

/** An alert the form raised, with its buttons by their text. */
type Question = {
  title: string;
  message: string;
  press: Record<string, (() => unknown) | undefined>;
};

/**
 * The forms that save one entry, each with its own screen and its own save down
 * to the mutation, on a ledger that takes one request under each request id.
 * The clock is the test's own. Only what needs a device is a stand-in.
 */
function saving() {
  const server = requestIdLedger();
  const clock = { now: Date.UTC(2027, 0, 1) };
  const questions: Question[] = [];
  const toasts: string[] = [];
  /** Where the form went, and whether it closed. */
  const opened: unknown[] = [];
  const left = { closed: false };

  const i18n = new I18n({ en });
  i18n.locale = "en";
  const t = (key: string, values?: Record<string, unknown>) =>
    i18n.t(key, values);
  const mutation = (field: string) => () => [
    async ({ variables }: { variables: { requestId: string } }) => {
      await server.write(variables);
      return { data: { [field]: { success: true } } };
    },
    {},
  ];
  const router = {
    back: () => (left.closed = true),
    canGoBack: () => true,
    navigate: () => undefined,
    push: (page: unknown) => opened.push(page),
    replace: () => undefined,
  };
  const invalidation = { invalidateLedgerData: async () => undefined };
  const react = {
    useCallback: (fn: unknown) => fn,
    useMemo: (fn: () => unknown) => fn(),
    useRef: (current: unknown) => ({ current }),
    useState: (initial: unknown) => [initial, () => undefined],
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      AccessibilityInfo: { announceForAccessibility: () => undefined },
      Alert: {
        alert: (
          title: string,
          message: string,
          buttons: { text: string; onPress?: () => unknown }[],
        ) =>
          questions.push({
            title,
            message,
            press: Object.fromEntries(
              buttons.map(({ text, onPress }) => [text, onPress]),
            ),
          }),
      },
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
      useIsFocused: () => true,
      useRouter: () => router,
    },
    "@apollo/client": { useApolloClient: () => ({}) },
    "@/generated-graphql/graphql": {
      useAddEntriesMutation: mutation("addEntries"),
      useBulkEntriesMutation: mutation("bulkEntries"),
      useLedgerFiscalYearEndQuery: () => ({ data: undefined }),
    },
    "@/translations": { i18n },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t, locale: "en" }),
    },
    "@/common/apollo/invalidate-ledger": invalidation,
    "./apollo/invalidate-ledger": invalidation,
    "@/common/haptics": {
      haptics: { success: () => undefined, error: () => undefined },
    },
    "@/common/hooks/use-toast": {
      useToast: () => ({
        showToast: ({ message }: { message: string }) => {
          toasts.push(message);
          return () => undefined;
        },
      }),
    },
    "@/common/hooks/use-is-here": { useIsHere: () => () => !left.closed },
    "@/common/hooks/use-read-back": {
      useReadBack: () => async () => undefined,
    },
    "@/screens/plan-screen/use-plan-offer": {
      usePlanOffer: () => ({ offerLedgerLimit: async () => null }),
    },
  };

  const loaded = new Map<string, Record<string, any>>();
  /** A module's own source, and that of what it imports. */
  const load = (id: string, from = SRC): Record<string, any> => {
    if (id in modules) return modules[id] as Record<string, any>;
    const target = id.startsWith("@/")
      ? path.join(SRC, id.slice(2))
      : id.startsWith(".")
        ? path.join(from, id)
        : null;
    if (target === null) return require(id);
    const file = [".ts", ".tsx", "/index.ts"]
      .map((end) => `${target}${end}`)
      .find((candidate) => fs.existsSync(candidate))!;
    const known = loaded.get(file);
    if (known) return known;
    const exports: Record<string, any> = {};
    loaded.set(file, exports);
    vm.runInNewContext(
      ts.transpileModule(fs.readFileSync(file, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
      }).outputText,
      {
        exports,
        require: (next: string) => load(next, path.dirname(file)),
        Error,
        Date: { now: () => clock.now },
        // Retries wait no real time here.
        setTimeout: (fn: () => void) => setTimeout(fn, 0),
      },
    );
    return exports;
  };
  /** A hook of the app's own, called once: its refs then last as the form does. */
  const own = (id: string, name: string) => {
    let value: unknown;
    return {
      [name]: (...args: unknown[]) => (value ??= load(id)[name](...args)),
    };
  };
  const ownHooks = () => ({
    "@/common/entry-write": load("@/common/entry-write"),
    "@/common/hooks/use-ledger-write": own(
      "@/common/hooks/use-ledger-write",
      "useLedgerWrite",
    ),
    "@/common/hooks/use-single-entry-write": own(
      "@/common/hooks/use-single-entry-write",
      "useSingleEntryWrite",
    ),
    "@/screens/multi-postings-transaction/hooks/use-add-entries-to-remote": own(
      "@/screens/multi-postings-transaction/hooks/use-add-entries-to-remote",
      "useAddEntriesToRemote",
    ),
    "@/common/hooks/use-earlier-save": own(
      "@/common/hooks/use-earlier-save",
      "useEarlierSave",
    ),
  });

  let pick: ((account: string) => void) | undefined;
  const shown: Record<string, unknown> = {
    ...modules,
    ...ownHooks(),
    "@/common/hooks": {
      useThemeStyle: () => ({}),
      useToast: () => ({ showToast: () => undefined }),
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
    "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
    "@/common/hooks/use-today": { useToday: () => "2027-01-01" },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: () => undefined,
    },
    "@/common/hooks/use-ledger-root-names": { useLedgerRootNames: () => ({}) },
    "@/common/hooks/use-ledger-meta": {
      useLedgerMeta: () => ({
        data: {
          accounts: [],
          currencies: ["USD"],
          options: { name_income: "Income" },
        },
        assets: ["Assets:Cash"],
        expenses: ["Expenses:Food"],
        currencies: ["USD"],
        loading: false,
        error: undefined,
      }),
    },
    "@/common/hooks/use-account-close-dates": {
      useAccountCloseDates: () => new Map(),
      useAccountCloseDatesState: () => ({
        closeDates: new Map(),
        settled: true,
      }),
    },
    "@/common/hooks/use-account-open-currencies": {
      useAccountOpenCurrencies: () => new Map(),
    },
    "@/common/account-close-dates": {
      closedBeforeDate: () => undefined,
      datesOn: () => ({}),
      isOpenOn: () => true,
      isSeedableOn: () => true,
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
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => LEDGER,
    },
    "@/components/inline-error": { InlineError: "InlineError" },
    "@/components/date-picker-modal": { DatePickerModal: "DatePickerModal" },
    "@/common/bidi": { isolateAccountPath: (name: string) => name },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      directionalIcon: (name: string) => name,
      isRtlLayout: () => false,
      trailingInputTextAlign: () => "right",
    },
    "react-native-gesture-handler": { Swipeable: "Swipeable" },
    "@/screens/account-picker-screen/push-account-picker": {
      pushAccountPicker: (
        _router: unknown,
        options: { onSelect: (account: string) => void },
      ) => {
        pick = options.onSelect;
      },
    },
  };

  /** What every form does: Done, and what it says under its fields. */
  const form = (screen: ReturnType<typeof loadScreen>) => ({
    server,
    clock,
    questions,
    toasts,
    opened,
    left,
    pressDone: async () => {
      const done: Node = screen
        .find((el) => el.type === "Stack.Screen")
        .props.options.headerRight();
      await done.props.onPress();
      screen.render();
    },
    /** Presses a button of the last question, and lets its save end. */
    answer: async (text: string) => {
      questions.at(-1)!.press[text]!();
      await new Promise((resolve) => setTimeout(resolve, 5));
      screen.render();
    },
    errors: () =>
      screen
        .findAll((el) => el.type === "InlineError")
        .map((el) => el.props.message as string),
  });
  const accountRow = (screen: ReturnType<typeof loadScreen>, label: string) =>
    screen.find(
      (el) =>
        el.type === "TouchableOpacity" && el.props.accessibilityLabel === label,
    );
  return { shown, form, accountRow, choose: (name: string) => pick?.(name) };
}

/** New Transaction, filled in: `amount` to Expenses:Food from Assets:Cash. */
export function newTransaction(amount: string) {
  const { shown, form, choose } = saving();
  const screen = loadScreen({
    file: "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    component: "MultiPostingsTransactionScreenComponent",
    expand: ["PostingRow"],
    real: [
      "./postings-utils",
      "./draft-dirty",
      "./inline-save-error",
      "@/common/single-flight",
      "@/common/currency-util",
      "@/common/format-util",
      "@/common/number-locale",
      "@/common/theme/spacing",
      "@/common/clean-free-text",
      "@/screens/receipt-capture-screen/receipt-utils",
    ],
    modules: shown,
  });
  screen.render();
  const row = (index: number) =>
    screen.findAll((el) => el.type === "Swipeable")[index]!;
  const input = () => screen.find((el) => el.type === "TextInput", row(0));
  const pickAccount = (index: number, account: string) => {
    screen
      .find(
        (el) =>
          el.type === "TouchableOpacity" && "accessibilityActions" in el.props,
        row(index),
      )
      .props.onPress();
    choose(account);
    screen.render();
  };
  const type = (text: string) => {
    input().props.onChangeText(text);
    screen.render();
  };
  pickAccount(0, "Assets:Cash");
  pickAccount(1, "Expenses:Food");
  type(amount);
  return {
    ...form(screen),
    type,
    pickAccount,
    typed: () => input().props.value as string,
  };
}

/** Open Account, filled in with `Assets:<name>`. */
export function openAccount(name: string) {
  const { shown, form } = saving();
  const screen = loadScreen({
    file: "screens/open-account-screen/open-account-screen.tsx",
    component: "OpenAccountScreenComponent",
    real: [
      "./account-name",
      "./open-account-entry",
      "./open-date",
      "@/common/account-root",
      "@/common/draft-dirty",
      "@/common/format-util",
    ],
    modules: {
      ...shown,
      "@/common/hooks/use-route-params": {
        useRouteParams: () => ({ prefill: name }),
      },
    },
  });
  screen.render();
  const input = () =>
    screen.find((el) => el.props.testID === "open-account-name-input");
  return {
    ...form(screen),
    type: (text: string) => {
      input().props.onChangeText(text);
      screen.render();
    },
    typed: () => input().props.value as string,
  };
}

/** Add Budget, filled in: `amount` a month on Expenses:Food. */
export function addBudget(amount: string) {
  const { shown, form, accountRow, choose } = saving();
  const screen = loadScreen({
    file: "screens/add-budget-screen/add-budget-screen.tsx",
    component: "AddBudgetScreenImpl",
    expand: ["FormRow"],
    real: [
      "./currency-options",
      "./interval-choice",
      "./update-date",
      "./amount-placeholder",
      "@/common/account-root",
      "@/common/currency-util",
      "@/common/draft-dirty",
      "@/common/format-util",
      "@/common/number-locale",
      "@/screens/open-account-screen/account-name",
      "@/screens/budget-screen/budget-focus",
      "@/screens/budget-screen/build-budget-entry",
      "@/screens/budget-screen/selectors/budget-labels",
      "@/screens/budget-screen/selectors/budget-selectors",
      "@/screens/multi-postings-transaction/postings-utils",
    ],
    modules: shown,
  });
  screen.render();
  const input = () =>
    screen.find((el) => el.props.testID === "add-budget-amount-input");
  const type = (text: string) => {
    input().props.onChangeText(text);
    screen.render();
  };
  accountRow(screen, en.account).props.onPress();
  choose("Expenses:Food");
  screen.render();
  type(amount);
  return { ...form(screen), type, typed: () => input().props.value as string };
}
