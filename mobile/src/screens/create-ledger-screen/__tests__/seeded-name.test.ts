import {
  fakeHookForm,
  loadScreen,
} from "../../../common/__tests__/fixtures/render-screen";

/**
 * w23-routine/566: a create without an answer has the ledgers read again while
 * its form is open. The new one arrives with that, and the form's default name
 * is made from the list.
 */
function openForm() {
  const directory = {
    ledgers: [] as { name: string }[],
    loading: true,
    refresh: async () => undefined,
  };
  const { form, module: hookForm } = fakeHookForm({
    name: "",
    description: "",
    private: true,
    template: "STARTER",
    currency: "USD",
  });
  const screen = loadScreen({
    file: "screens/create-ledger-screen/create-ledger-screen.tsx",
    component: "CreateLedgerScreen",
    effects: true,
    real: ["./ledger-name", "./ledger-currency"],
    modules: {
      "react-native": {
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles },
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "react-hook-form": hookForm,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "expo-localization": { getLocales: () => [] },
      "@/generated-graphql/graphql": {
        useCreateLedgerMutation: () => [],
        useCreateLedgerInCurrencyMutation: () => [],
        useCreateLedgerOnceMutation: () => [undefined, { loading: false }],
      },
      "../plan-screen/use-plan-offer": { usePlanOffer: () => ({}) },
      "@/common/hooks/use-focused-field-in-view": {
        useFocusedFieldInView: () => ({ ref: { current: null } }),
      },
      "@/common/hooks/use-current-user": {
        useSavedDefaultCurrency: () => null,
      },
      "@/common/ledger-directory/ledger-directory-provider": {
        useLedgerDirectory: () => directory,
      },
    },
  });
  screen.render();
  return {
    form,
    /** The list of ledgers is read, and holds these. */
    lists: (...names: string[]) => {
      directory.loading = false;
      directory.ledgers = names.map((name) => ({ name }));
      screen.render();
    },
  };
}

describe("New ledger's name when the ledgers are read again", () => {
  it("is seeded with the first list", () => {
    const { form, lists } = openForm();
    expect(form.values.name).toBe("");
    lists("my-book");
    expect(/^my-book-/.test(String(form.values.name))).toBe(true);
  });

  it("stays the one that was sent, though the list now holds it", () => {
    const { form, lists } = openForm();
    lists();
    const sent = form.values.name;
    lists(String(sent));
    expect(form.values.name).toBe(sent);
  });

  it("stays empty while the user has cleared it to type another", () => {
    const { form, lists } = openForm();
    lists();
    form.values.name = "";
    lists("my-book", "books");
    expect(form.values.name).toBe("");
  });
});
