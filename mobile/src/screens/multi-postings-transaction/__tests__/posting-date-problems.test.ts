import { closeDatesOf } from "../../../common/account-close-dates";
import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { postingDateProblems } from "../postings-utils";

// w23-routine/430: New Transaction kept an account a later date change made
// closed, with nothing on the row and Done live; only the server's refusal
// said why. Each posting's account is now checked against the form's date, as
// Add Budget checks its account (w21/877, w21/948).
const JAR = "Assets:Jar";
const closeDates = closeDatesOf([
  { account: JAR, openedAt: "2026-10-01", closedAt: "2026-12-01" },
  { account: "Assets:Cash", openedAt: "2020-01-01" },
  { account: "Expenses:Food", openedAt: "2020-01-01" },
]);

describe("postingDateProblems", () => {
  const on = (date: string, account = JAR) =>
    postingDateProblems([{ account }], date, closeDates)[0];

  it("flags an account closed before the date", () => {
    expect(on("2026-12-13")).toEqual({ kind: "closed", on: "2026-12-01" });
    expect(on("2026-12-02")).toEqual({ kind: "closed", on: "2026-12-01" });
  });

  it("takes an entry dated on the close day, as the ledger does", () => {
    expect(on("2026-12-01")).toBe(null);
    expect(on("2026-11-13")).toBe(null);
  });

  it("flags an account opened after the date", () => {
    expect(on("2026-09-30")).toEqual({ kind: "opensLater", on: "2026-10-01" });
    expect(on("2026-10-01")).toBe(null);
  });

  it("does not flag an account whose dates are not known", () => {
    expect(on("2026-12-13", "Assets:Unknown")).toBe(null);
    expect(
      postingDateProblems([{ account: JAR }], "2026-12-13", closeDatesOf([])),
    ).toEqual([null]);
  });

  // w23-routine/542: the row said "closed" on every day after the first close.
  it("goes by the dates of that day for an account opened again", () => {
    const again = closeDatesOf([
      { account: JAR, openedAt: "2026-09-01", closedAt: null },
      { account: JAR, openedAt: "2026-01-01", closedAt: "2026-06-30" },
    ]);
    const problem = (date: string) =>
      postingDateProblems([{ account: JAR }], date, again)[0];
    expect(problem("2026-12-25")).toBe(null);
    expect(problem("2026-03-15")).toBe(null);
    expect(problem("2026-07-15")).toEqual({ kind: "closed", on: "2026-06-30" });
    expect(problem("2025-12-31")).toEqual({
      kind: "opensLater",
      on: "2026-01-01",
    });
  });

  it("answers each row, an empty one with nothing", () => {
    expect(
      postingDateProblems(
        [{ account: "Assets:Cash" }, { account: "" }, { account: JAR }],
        "2026-12-13",
        closeDates,
      ),
    ).toEqual([null, null, { kind: "closed", on: "2026-12-01" }]);
  });
});

function openForm() {
  let pick: ((account: string) => void) | undefined;
  let writes = 0;
  const toasts: string[] = [];
  const screen = loadScreen({
    file: "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    component: "MultiPostingsTransactionScreenComponent",
    expand: ["PostingRow"],
    real: [
      "./postings-utils",
      "./draft-dirty",
      "./inline-save-error",
      "@/common/account-close-dates",
      "@/common/account-util",
      "@/common/single-flight",
      "@/common/format-util",
      "@/common/number-locale",
      "@/common/theme/spacing",
    ],
    modules: {
      "react-native": {
        AccessibilityInfo: { announceForAccessibility: () => undefined },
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
        useRouter: () => ({
          back: () => undefined,
          canGoBack: () => true,
          navigate: () => undefined,
          replace: () => undefined,
        }),
      },
      "react-native-gesture-handler": { Swipeable: "Swipeable" },
      "@/components/date-picker-modal": { DatePickerModal: "DatePickerModal" },
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard: () => undefined,
      },
      "@/common/hooks/use-ledger-write": {
        useLedgerWrite: () => async () => {
          writes += 1;
          return { ok: false, message: "Refused" };
        },
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () => ({
          data: { currencies: ["USD"] },
          assets: ["Assets:Cash", JAR],
          expenses: ["Expenses:Food"],
          currencies: ["USD"],
          loading: false,
          error: undefined,
        }),
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDatesState: () => ({ closeDates, settled: true }),
      },
      "@/common/currency-util": {
        currencyMinorUnits: () => 2,
        ledgerPrimaryCurrency: () => "USD",
      },
      "@/screens/receipt-capture-screen/receipt-utils": {
        prefilledCurrency: () => ({ currency: "USD", unread: false }),
      },
      "@/screens/account-picker-screen/push-account-picker": {
        pushAccountPicker: (
          _router: unknown,
          options: { onSelect: (account: string) => void },
        ) => {
          pick = options.onSelect;
        },
      },
      "@/screens/multi-postings-transaction/list-item": {
        ListItem: "ListItem",
      },
      "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks": {
        useThemeStyle: () => ({}),
        useToast: () => ({
          showToast: ({ message }: { message: string }) => {
            toasts.push(message);
          },
        }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, params?: Record<string, string>) =>
            params?.name ? `${key}: ${params.name} ${params.date}` : key,
          locale: "en",
        }),
      },
      "@/common/date-format": { formatLedgerDate: (iso: string) => iso },
      "@/components/inline-error": { InlineError: "InlineError" },
      "@/common/bidi": { isolateAccountPath: (name: string) => name },
      "@/common/number-utils": {
        formatMoneyWithCurrency: (amount: number) => String(amount),
      },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        isRtlLayout: () => false,
        trailingInputTextAlign: () => "right",
      },
    },
  });
  screen.render();

  const rows = () => screen.findAll((el) => el.type === "Swipeable");
  const accountButton = (row: Node) =>
    screen.find(
      (el) =>
        el.type === "TouchableOpacity" && "accessibilityActions" in el.props,
      row,
    );
  const done = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();

  return {
    get writes() {
      return writes;
    },
    toasts,
    setDate: (iso: string) => {
      const [year, month, day] = iso.split("-").map(Number);
      screen
        .find((el) => el.type === "DatePickerModal")
        .props.onConfirm(new Date(year!, month! - 1, day!));
      screen.render();
    },
    pickAccount: (index: number, account: string) => {
      accountButton(rows()[index]!).props.onPress();
      pick?.(account);
      screen.render();
    },
    typeAmount: (index: number, text: string) => {
      screen
        .find((el) => el.type === "TextInput", rows()[index]!)
        .props.onChangeText(text);
      screen.render();
    },
    /** Each row's notice about its account and the date, as VoiceOver reads it. */
    notices: () =>
      rows().map(
        (row) =>
          screen.findAll(
            (el) =>
              el.type === "InlineError" &&
              el.props.testID?.startsWith("new-transaction-account-date-"),
            row,
          )[0]?.props.message.spoken ?? null,
      ),
    doneDisabled: (): boolean => done().props.accessibilityState.disabled,
    pressDone: () => done().props.onPress() as Promise<void>,
  };
}

describe("New Transaction after the date moves past a picked account", () => {
  /** The jar, picked while it was open, balanced against Food. */
  function pickedOnNov13() {
    const form = openForm();
    form.setDate("2026-11-13");
    form.pickAccount(0, JAR);
    form.pickAccount(1, "Expenses:Food");
    form.typeAmount(0, "5");
    return form;
  }

  it("takes the jar while the date is one it was open on", () => {
    const form = pickedOnNov13();
    expect(form.notices()).toEqual([null, null]);
    expect(form.doneDisabled()).toBe(false);
  });

  it("says the jar closed, and Done writes nothing", async () => {
    const form = pickedOnNov13();
    form.setDate("2026-12-13");
    expect(form.notices()).toEqual([
      "accountPickerClosedOn: Assets:Jar 2026-12-01",
      null,
    ]);
    expect(form.doneDisabled()).toBe(true);
    await form.pressDone();
    expect(form.writes).toBe(0);
    expect(form.toasts).toEqual([
      "accountPickerClosedOn: Assets:Jar 2026-12-01",
    ]);
  });

  it("clears the notice when the date goes back", () => {
    const form = pickedOnNov13();
    form.setDate("2026-12-13");
    form.setDate("2026-11-13");
    expect(form.notices()).toEqual([null, null]);
    expect(form.doneDisabled()).toBe(false);
  });

  it("says when the jar opens on a date before it", () => {
    const form = pickedOnNov13();
    form.setDate("2026-09-13");
    expect(form.notices()).toEqual([
      "accountPickerOpensOn: Assets:Jar 2026-10-01",
      null,
    ]);
    expect(form.doneDisabled()).toBe(true);
  });
});
