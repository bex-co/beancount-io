import {
  fakeHookForm,
  heldWrite,
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { createLedgerWrite } from "../create-ledger-write";

// w23-routine/402: New ledger's fields took edits while the create was on its
// way, and the screen closed over them when the create it had already sent
// landed. They now hold still until it settles, and a failed create frees them
// again.
function openForm() {
  const write = heldWrite<unknown>();
  const guard: { writing?: boolean } = {};
  const { form, module: hookForm } = fakeHookForm({
    name: "household",
    description: "",
    private: true,
    template: "STARTER",
    currency: "USD",
  });
  const screen = loadScreen({
    file: "screens/create-ledger-screen/create-ledger-screen.tsx",
    component: "CreateLedgerScreen",
    expand: ["Controller"],
    real: [
      "./ledger-name",
      "./ledger-currency",
      "./revalidate-on-edit",
      "@/common/graphql-error-codes",
      "@/common/ledger-refusal",
    ],
    modules: {
      "react-native": {
        ActivityIndicator: "ActivityIndicator",
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Switch: "Switch",
        Text: "Text",
        TextInput: "TextInput",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        router: { dismissTo: () => undefined },
      },
      "expo-localization": { getLocales: () => [] },
      "react-hook-form": hookForm,
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard: (
          _dirty: boolean,
          _leavingSaved: unknown,
          writing: boolean,
        ) => {
          guard.writing = writing;
        },
      },
      "@/generated-graphql/graphql": {
        useCreateLedgerMutation: () => [write.run],
        useCreateLedgerInCurrencyMutation: () => [write.run],
        useCreateLedgerOnceMutation: () => [write.run, { loading: false }],
        LedgerTemplate: { Sample: "SAMPLE" },
      },
      "./create-ledger-write": { useCreateLedgerWrite: createLedgerWrite },
      "@/common/ledger-directory/ledger-directory-provider": {
        useLedgerDirectory: () => ({
          ledgers: [],
          loading: false,
          refresh: async () => undefined,
        }),
      },
      "@/common/hooks/use-current-user": {
        useSavedDefaultCurrency: () => null,
      },
      "@/common/graphql-unsupported": {
        isUnsupportedDocumentError: () => false,
      },
      "../plan-screen/use-plan-offer": {
        usePlanOffer: () => ({
          offers: async () => false,
          openPlans: () => {},
        }),
      },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/components/inline-error": { InlineError: "InlineError" },
    },
  });
  screen.render();

  const labelled = (label: string) =>
    screen.find((el) => el.props.accessibilityLabel === label);
  const create = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();

  return {
    form,
    write,
    guard,
    render: screen.render,
    findAll: screen.findAll,
    create: () => {
      create().props.onPress();
      screen.render();
    },
    /** Whether each field refuses edits: name, description, private, the two templates, currency. */
    held: () => [
      labelled("createLedgerName").props.editable === false,
      labelled("createLedgerDescription").props.editable === false,
      labelled("createLedgerPrivate").props.disabled === true,
      labelled("createLedgerTemplateStarter").props.disabled === true,
      labelled("createLedgerTemplateSample").props.disabled === true,
      labelled("createLedgerCurrency").props.editable === false,
    ],
  };
}

describe("New ledger while the create is on its way", () => {
  it("takes edits before Create", () => {
    expect(openForm().held()).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("holds every field still until the create settles", async () => {
    const form = openForm();
    form.create();
    expect(form.write.writing).toBe(true);
    expect(form.guard.writing).toBe(true);
    expect(form.held()).toEqual([true, true, true, true, true, true]);

    form.write.fail(new Error("offline"));
    await form.form.submitted;
    form.render();
    expect(form.held()).toEqual([false, false, false, false, false, false]);
    expect(
      form
        .findAll((el) => el.type === "InlineError")
        .map((el) => el.props.message),
    ).toEqual(["createLedgerGenericError"]);
  });
});
