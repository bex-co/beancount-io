import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/368: Add Budget asked before Back only once an amount was typed
// (w21/631), so an account found in the picker, an interval, a date or a
// currency went without asking, where Open Account asks for the same kind of
// change (w21/810). The screen runs here with its hooks replaced, so each field
// is changed through the handler its row calls.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const SRC = path.join(__dirname, "..", "..", "..");
const SCREEN_DIR = path.join(__dirname, "..");
// Pure modules the screen's logic runs on, loaded for real.
const REAL = new Set([
  "./currency-options",
  "./interval-choice",
  "./update-date",
  "./amount-placeholder",
  "@/common/draft-dirty",
  "@/common/format-util",
  "@/screens/open-account-screen/account-name",
  "@/screens/budget-screen/build-budget-entry",
  "@/screens/budget-screen/selectors/budget-labels",
]);

const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

const compiled = ts.transpileModule(
  fs.readFileSync(path.join(SCREEN_DIR, "add-budget-screen.tsx"), "utf8"),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  },
).outputText;

type Meta = {
  data?: { currencies: string[]; options: { name_income: string } };
  currencies: string[];
  loading: boolean;
};

const LOADED: Meta = {
  data: { currencies: ["USD", "EUR"], options: { name_income: "Income" } },
  currencies: ["USD"],
  loading: false,
};

function openForm(params: Record<string, string> = {}, meta = LOADED) {
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let stateAt = 0;
  let refAt = 0;
  let asks: {
    dirty: boolean;
    leavingSaved?: { current: boolean };
    writing?: boolean;
  } = {
    dirty: false,
  };
  let pickAccount: ((account: string) => void) | undefined;
  let tree: Node | undefined;
  // `writing`: what the write hook reports as its `loading`.
  const form = { meta, writing: false };

  const react = {
    Fragment: "Fragment",
    createElement: (type: unknown, props: any, ...children: unknown[]) => ({
      type,
      props: props ?? {},
      children: children
        .flat()
        .filter((child) => child != null && child !== false),
    }),
    useState: (initial: unknown) => {
      const at = stateAt++;
      if (!(at in states)) {
        states[at] = typeof initial === "function" ? initial() : initial;
      }
      return [
        states[at],
        (next: unknown) => {
          states[at] =
            typeof next === "function" ? next(states[at]) : (next as unknown);
        },
      ];
    },
    useRef: (initial: unknown) => {
      const at = refAt++;
      refs[at] ??= { current: initial };
      return refs[at];
    },
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useEffect: () => undefined,
  };
  const modules: Record<string, unknown> = {
    react,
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
        push: () => undefined,
        back: () => undefined,
        canGoBack: () => true,
        replace: () => undefined,
      }),
    },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: (
        dirty: boolean,
        leavingSaved?: { current: boolean },
        writing?: boolean,
      ) => {
        asks = { dirty, leavingSaved, writing };
      },
    },
    "@/common/hooks/use-route-params": { useRouteParams: () => params },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/common/hooks/use-session": { useSession: () => ({ userId: "u1" }) },
    "@/common/hooks/use-ledger-meta": {
      useLedgerMeta: () => ({ ...form.meta, error: undefined }),
    },
    "@/common/hooks/use-single-entry-write": {
      useSingleEntryWrite: () => ({
        writeEntry: async () => ({ ok: true }),
        loading: form.writing,
      }),
    },
    "@/common/hooks/use-is-here": { useIsHere: () => () => true },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
    "@/common/theme": {
      headerActionMaxFontSizeMultiplier: 1.4,
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/common/haptics": { haptics: { success() {}, error() {} } },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      directionalIcon: (name: string) => name,
      trailingInputTextAlign: () => "right",
    },
    "@/common/bidi": { isolateAccountPath: (name: string) => name },
    "@/screens/account-picker-screen/push-account-picker": {
      pushAccountPicker: (
        _router: unknown,
        options: { onSelect: (account: string) => void },
      ) => {
        pickAccount = options.onSelect;
      },
    },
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
    "@/components/date-picker-modal": { DatePickerModal: "DatePickerModal" },
    "@/components/picker": { Picker: "Picker" },
    "@/components/text-input-modal": { TextInputModal: "TextInputModal" },
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${compiled}\nexports.AddBudgetScreenImpl = AddBudgetScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => {
        if (REAL.has(id)) {
          return require(
            id.startsWith("@/")
              ? path.join(SRC, id.slice(2))
              : path.join(SCREEN_DIR, id),
          );
        }
        return id in modules ? modules[id] : stub;
      },
    },
  );

  const render = (): boolean => {
    stateAt = 0;
    refAt = 0;
    tree = exports.AddBudgetScreenImpl();
    return asks.dirty;
  };
  const find = (match: (node: Node) => boolean): Node => {
    const walk = (node: unknown): Node | undefined => {
      if (!node || typeof node !== "object") return undefined;
      const el = node as Node;
      if (match(el)) return el;
      for (const child of el.children ?? []) {
        const found = walk(child);
        if (found) return found;
      }
      return undefined;
    };
    const found = walk(tree);
    if (!found) throw new Error("element not rendered");
    return found;
  };
  const row = (label: string) =>
    find((el) => typeof el.type === "function" && el.props.label === label);
  const wheel = (value: string) => {
    find((el) => el.type === "Picker").props.onSelect({ value, label: value });
    return render();
  };
  render();

  return {
    form,
    render,
    find,
    asks: () => asks,
    shownCurrency: () => row("currency").props.value as string,
    pickInterval: (value: string) => {
      row("budgetInterval").props.onPress();
      render();
      return wheel(value);
    },
    pickCurrency: (value: string) => {
      row("currency").props.onPress();
      render();
      return wheel(value);
    },
    typeCurrency: (code: string) => {
      row("currency").props.onPress();
      render();
      wheel("__other_currency__");
      find((el) => el.type === "TextInputModal").props.onConfirm(code);
      return render();
    },
    pickDate: (date: Date) => {
      find((el) => el.type === "DatePickerModal").props.onConfirm(date);
      return render();
    },
    pickAccount: (account: string) => {
      row("account").props.onPress();
      pickAccount?.(account);
      return render();
    },
    typeAmount: (amount: string) => {
      find(
        (el) => el.props.testID === "add-budget-amount-input",
      ).props.onChangeText(amount);
      return render();
    },
    save: async () => {
      const done = find(
        (el) => el.type === "Stack.Screen",
      ).props.options.headerRight().props.onPress;
      await done();
      return render();
    },
  };
}

const LONG_AGO = new Date(2020, 0, 6);
const CARD = {
  account: "Expenses:Food",
  interval: "year",
  currency: "EUR",
  currentAmount: "1200",
  currentDate: "2026-01-01",
};

describe("Back from Add Budget", () => {
  const changes: [string, (form: ReturnType<typeof openForm>) => boolean][] = [
    ["interval", (form) => form.pickInterval("YEARLY")],
    ["date", (form) => form.pickDate(LONG_AGO)],
    ["account", (form) => form.pickAccount("Expenses:Food:Coffee")],
    ["currency", (form) => form.pickCurrency("EUR")],
    ["typed currency", (form) => form.typeCurrency("jpy")],
    ["amount", (form) => form.typeAmount("50")],
  ];
  for (const [field, change] of changes) {
    it(`asks once only the ${field} has changed`, () => {
      const form = openForm();
      expect(form.render()).toBe(false);
      expect(change(form)).toBe(true);
    });
  }

  it("leaves an untouched form without asking", () => {
    expect(openForm().render()).toBe(false);
    expect(openForm(CARD).render()).toBe(false);
  });

  it("does not count the currency the ledger settles on", () => {
    const form = openForm({}, { currencies: [], loading: true });
    expect([form.render(), form.shownCurrency()]).toEqual([false, ""]);
    form.form.meta = LOADED;
    expect([form.render(), form.shownCurrency()]).toEqual([false, "USD"]);
  });

  it("does not ask for the currency it already showed, or a change undone", () => {
    const form = openForm();
    expect(form.pickCurrency("USD")).toBe(false);
    expect(form.pickInterval("WEEKLY")).toBe(true);
    expect(form.pickInterval("MONTHLY")).toBe(false);
  });

  it("asks on an Update only for what was changed on it", () => {
    expect(openForm(CARD).pickInterval("MONTHLY")).toBe(true);
    expect(openForm(CARD).pickDate(new Date(2026, 1, 2))).toBe(true);
    expect(openForm(CARD).typeAmount("1500")).toBe(true);
    expect(openForm(CARD).pickInterval("YEARLY")).toBe(false);
  });

  it("does not ask on the Back a save makes", async () => {
    const form = openForm();
    form.pickAccount("Expenses:Food:Coffee");
    expect(form.typeAmount("50")).toBe(true);
    expect(await form.save()).toBe(false);
    expect(form.asks().leavingSaved?.current).toBe(true);
  });

  // w23-routine/401: the guard holds Back, instead of asking, while Done's
  // write is on its way.
  it("tells the guard while Done's write is on its way", () => {
    const form = openForm();
    form.typeAmount("50");
    expect(form.asks().writing).toBe(false);
    form.form.writing = true;
    form.render();
    expect(form.asks().writing).toBe(true);
  });
});
