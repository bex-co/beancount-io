import {
  heldWrite,
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/402: during "Opening…" the name field took a typed "D" and the
// preview promised it, then the write that was already sent landed, the form
// closed, and the account was opened without the "D". Every field now holds
// still while the write is on its way, and a failed write frees them again.
function openForm() {
  const write = heldWrite<{ ok: boolean; message?: string }>();
  const guard: { writing?: boolean } = {};
  const screen = loadScreen({
    file: "screens/open-account-screen/open-account-screen.tsx",
    component: "OpenAccountScreenComponent",
    real: [
      "./account-name",
      "./open-date",
      "@/common/draft-dirty",
      "@/common/format-util",
    ],
    modules: {
      "react-native": {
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
          data: { accounts: ["Assets:Cash"], currencies: ["USD"] },
          currencies: ["USD"],
          error: undefined,
        }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/components/inline-error": { InlineError: "InlineError" },
      "@/common/bidi": { isolateAccountPath: (name: string) => name },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
      },
    },
  });
  screen.render();

  const byTestId = (id: string) => screen.find((el) => el.props.testID === id);
  const row = (label: string) =>
    screen.find(
      (el) =>
        el.type === "TouchableOpacity" && el.props.accessibilityLabel === label,
    );
  const done = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();

  return {
    write,
    guard,
    render: screen.render,
    findAll: screen.findAll,
    typeName: (text: string) => {
      byTestId("open-account-name-input").props.onChangeText(text);
      screen.render();
    },
    pressDone: () => done().props.onPress() as Promise<void>,
    doneLabel: () => done().children[0] as Node,
    /** Whether each field refuses edits: type, name, currency, date. */
    held: () => [
      byTestId("open-account-prefix-picker").props.disabled === true,
      byTestId("open-account-name-input").props.editable === false,
      row("currency").props.disabled === true,
      row("openDate").props.disabled === true,
    ],
  };
}

describe("Open Account while Done's write is on its way", () => {
  it("takes edits before Done", () => {
    const form = openForm();
    form.typeName("Bank");
    expect(form.held()).toEqual([false, false, false, false]);
  });

  it("holds every field still until the write settles", async () => {
    const form = openForm();
    form.typeName("Bank");
    const saving = form.pressDone();
    form.render();
    expect(form.doneLabel().children).toEqual(["openAccountSaving"]);
    expect(form.guard.writing).toBe(true);
    expect(form.held()).toEqual([true, true, true, true]);

    form.write.settle({ ok: false, message: "Refused" });
    await saving;
    form.render();
    expect(form.held()).toEqual([false, false, false, false]);
    expect(
      form
        .findAll((el) => el.type === "InlineError")
        .map((el) => el.props.message),
    ).toEqual(["Refused"]);
  });
});
