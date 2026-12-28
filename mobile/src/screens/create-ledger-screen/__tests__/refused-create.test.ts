/**
 * w23-routine/503: a refused Create shows what it refused. Name's error is at
 * the form's top and Currency's at its end, and with a large text size one of
 * them is out of sight. iOS's scroll-to-top used to answer the tap on Create,
 * which hid a refused currency.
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

/** The form at its middle, with `refuse` for a Create that shows these errors. */
async function openForm() {
  reset();
  const form = { errors: {} as Record<string, unknown>, submitCount: 0 };
  const scrolls: string[] = [];
  const scrollView = {
    scrollTo: ({ y }: { y: number }) => scrolls.push(`to ${y}`),
    scrollToEnd: () => scrolls.push("to the end"),
  };
  const { CreateLedgerScreen } = load(
    path.join(SRC, "screens/create-ledger-screen/create-ledger-screen.tsx"),
    {
      react,
      "react-native": {
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        ScrollView: "ScrollView",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-localization": { getLocales: () => [] },
      "react-hook-form": {
        useForm: () => ({
          handleSubmit: () => () => undefined,
          watch: (name?: string) => (name ? "household" : {}),
          getFieldState: () => ({ isDirty: false }),
          setValue: () => undefined,
          formState: { ...form, isSubmitting: false },
        }),
      },
      "@/generated-graphql/graphql": {
        useCreateLedgerMutation: () => [stub, { loading: false }],
        useCreateLedgerInCurrencyMutation: () => [stub],
        useCreateLedgerOnceMutation: () => [stub, { loading: false }],
      },
      "@/common/ledger-directory/ledger-directory-provider": {
        useLedgerDirectory: () => ({ ledgers: [], loading: false }),
      },
      "@/common/hooks/use-focused-field-in-view": {
        useFocusedFieldInView: () =>
          react.useMemo(() => ({ ref: { current: scrollView } }), []),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "./ledger-name": require("../ledger-name"),
    },
    () => stub,
  );
  let tree: unknown;
  const root = mount(() => {
    tree = CreateLedgerScreen();
  });
  await pass(0);
  expect(nodes(tree, "ScrollView").length).toBe(1);
  const render = async (next: Partial<typeof form>) => {
    Object.assign(form, next);
    root.render();
    await pass(0);
  };
  return {
    scrolls,
    /** Create, refused with an error on each of these fields. */
    refuse: (...fields: string[]) =>
      render({
        errors: Object.fromEntries(fields.map((f) => [f, { message: f }])),
        submitCount: form.submitCount + 1,
      }),
    /** An edit that leaves an error on each of these fields. */
    edit: (...fields: string[]) =>
      render({
        errors: Object.fromEntries(fields.map((f) => [f, { message: f }])),
      }),
  };
}

describe("New ledger after a refused Create", () => {
  for (const [field, shown] of [
    ["name", "to 0"],
    ["description", "to 0"],
    ["currency", "to the end"],
    ["root", "to the end"],
  ]) {
    it(`shows the error of ${field}`, async () => {
      const { scrolls, refuse } = await openForm();
      expect(scrolls).toEqual([]);
      await refuse(field!);
      expect(scrolls).toEqual([shown]);
    });
  }

  it("shows the first of two", async () => {
    const { scrolls, refuse } = await openForm();
    await refuse("currency", "name");
    expect(scrolls).toEqual(["to 0"]);
  });

  it("stays where the user is while they correct it, and shows the next refusal", async () => {
    const { scrolls, refuse, edit } = await openForm();
    await refuse("currency", "name");
    await edit("currency", "name");
    await edit("name");
    expect(scrolls).toEqual(["to 0"]);
    await refuse("currency");
    expect(scrolls).toEqual(["to 0", "to the end"]);
  });
});
