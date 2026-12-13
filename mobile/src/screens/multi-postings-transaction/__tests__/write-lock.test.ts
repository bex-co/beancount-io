import {
  heldWrite,
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/402: New Transaction took edits during "Saving…" and closed over
// them when the write it had already sent landed. Every field now holds still
// while the write is on its way, and a failed write frees them again.
type Outcome = { ok: true } | { ok: false; message: string };

function openForm() {
  const write = heldWrite<Outcome>();
  const guard: { writing?: boolean } = {};
  let pick: ((account: string) => void) | undefined;
  const screen = loadScreen({
    file: "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    component: "MultiPostingsTransactionScreenComponent",
    expand: ["PostingRow"],
    real: [
      "./postings-utils",
      "./draft-dirty",
      "./inline-save-error",
      "@/common/single-flight",
      "@/common/format-util",
      "@/common/number-locale",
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
        useRouter: () => ({
          back: () => undefined,
          canGoBack: () => true,
          navigate: () => undefined,
          replace: () => undefined,
        }),
      },
      "react-native-gesture-handler": { Swipeable: "Swipeable" },
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard: (
          _dirty: boolean,
          _leavingSaved: unknown,
          writing: boolean,
        ) => {
          guard.writing = writing;
        },
      },
      "@/common/hooks/use-ledger-write": {
        useLedgerWrite: () => () => write.run(),
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () => ({
          data: { currencies: ["USD"] },
          assets: ["Assets:Cash"],
          expenses: ["Expenses:Food"],
          currencies: ["USD"],
          loading: false,
          error: undefined,
        }),
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDatesState: () => ({
          closeDates: new Map(),
          settled: true,
        }),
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
        useToast: () => ({ showToast: () => undefined }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
      "@/components/inline-error": { InlineError: "InlineError" },
      "@/common/bidi": { isolateAccountPath: (name: string) => name },
      "@/common/account-util": { breakableAccount: (name: string) => name },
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
  const amountInput = (row: Node) =>
    screen.find((el) => el.type === "TextInput", row);
  const addPosting = () =>
    screen.find(
      (el) =>
        el.type === "TouchableOpacity" &&
        el.props.accessibilityLabel === "addPosting",
    );
  const done = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();

  return {
    write,
    guard,
    render: screen.render,
    findAll: screen.findAll,
    rows,
    addPosting: () => {
      addPosting().props.onPress();
      screen.render();
    },
    pickAccount: (index: number, account: string) => {
      accountButton(rows()[index]!).props.onPress();
      pick?.(account);
      screen.render();
    },
    typeAmount: (index: number, text: string) => {
      amountInput(rows()[index]!).props.onChangeText(text);
      screen.render();
    },
    pressDone: () => done().props.onPress() as Promise<void>,
    /** Whether each field refuses edits, the header rows first, then each posting's controls, then Add posting. */
    held: () => [
      ...screen
        .findAll((el) => el.type === "ListItem")
        .map((el) => el.props.disabled),
      ...rows().flatMap((row) => [
        accountButton(row).props.disabled,
        amountInput(row).props.editable === false,
        ...screen
          .findAll(
            (el) =>
              el.type === "TouchableOpacity" &&
              el.props.onPress !== undefined &&
              !("accessibilityActions" in el.props),
            row,
          )
          .map((el) => el.props.disabled),
      ]),
      addPosting().props.disabled,
    ],
    /** Whether a posting row offers its remove action, by swipe or to VoiceOver. */
    removable: () =>
      rows().map(
        (row) =>
          row.props.renderRightActions !== undefined &&
          accountButton(row).props.accessibilityActions !== undefined,
      ),
  };
}

/** A three-posting entry, balanced by its automatic last row. */
function filledForm() {
  const form = openForm();
  form.addPosting();
  form.pickAccount(0, "Assets:Cash");
  form.pickAccount(1, "Expenses:Food");
  form.pickAccount(2, "Expenses:Tips");
  form.typeAmount(0, "10");
  form.typeAmount(1, "8");
  return form;
}

describe("New Transaction while Done's write is on its way", () => {
  it("takes edits before Done", () => {
    const form = filledForm();
    const held = form.held();
    // Date, payee and narration; each posting's account, amount and sign, and
    // the last one's Auto; then Add posting.
    expect(held.length).toBe(3 + 3 * 3 + 1 + 1);
    expect(held.every((field) => !field)).toBe(true);
    expect(form.removable()).toEqual([true, true, true]);
  });

  it("holds every field still until the write settles", async () => {
    const form = filledForm();
    const before = form.held().length;
    const saving = form.pressDone();
    form.render();
    expect(form.write.writing).toBe(true);
    expect(form.guard.writing).toBe(true);
    expect(form.held().length).toBe(before);
    expect(form.held().every((field) => field === true)).toBe(true);
    expect(form.removable()).toEqual([false, false, false]);

    form.write.settle({ ok: false, message: "Refused" });
    await saving;
    form.render();
    expect(form.held().every((field) => !field)).toBe(true);
    expect(form.removable()).toEqual([true, true, true]);
    expect(
      form
        .findAll((el) => el.props.testID === "new-transaction-save-error")
        .map((el) => el.props.message),
    ).toEqual(["Refused"]);
  });

  it("holds a header row still when the form says so", () => {
    const item = loadScreen({
      file: "screens/multi-postings-transaction/list-item.tsx",
      component: "ListItem",
      modules: {
        "react-native": {
          StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
          Text: "Text",
          TouchableOpacity: "TouchableOpacity",
          View: "View",
          useWindowDimensions: () => ({ fontScale: 1 }),
        },
        "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      },
    });
    const row = (disabled?: boolean) =>
      (
        item.render({
          title: "PAYEE",
          onPress: () => undefined,
          disabled,
        }) as Node
      ).props.disabled;
    expect([row(true), row(false), row()]).toEqual([true, false, undefined]);
  });
});
