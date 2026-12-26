import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as names from "../ledger-name";
import * as currency from "../ledger-currency";
import * as freeText from "../../../common/clean-free-text";
import * as unsupported from "../../../common/graphql-unsupported";
import {
  editorLockModules,
  pass,
  reset,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { setNumberLocale } from "../../../common/number-locale";
import * as numberUtils from "../../../common/number-utils";

type Values = {
  template: "STARTER" | "SAMPLE";
  currency: string;
  description?: string;
};

// Run the real submission handler, replacing only UI/form hosts and its IO.
function screen(
  refreshFails: boolean,
  here = true,
  {
    values = { template: "STARTER", currency: "USD" } as Values,
    olderServer = false,
    // What CreateLedger throws instead of creating, and whether the plan
    // sheet is offered for it.
    refusal = undefined as unknown,
    offered = false,
    // The directory's read gets no answer.
    refreshHangs = false,
  } = {},
) {
  const events: string[] = [];
  const offersAsked: string[] = [];
  const stateSets: unknown[] = [];
  // The message each form error shows.
  const formErrors: Record<string, string | undefined> = {};
  const sent: { document: string; variables: unknown }[] = [];
  let submit: () => Promise<void> = async () => {};
  // What the screen handed its unsaved-changes guard, and whether a create
  // was marked saved by the time it navigated (w23-routine/332).
  let leavingSaved: { current: boolean } | undefined;
  let savedAtNavigate: boolean | undefined;
  const created = {
    id: "new",
    name: "new",
    fullName: "owner/new",
    private: true,
  };
  // What the screen rendered, and the schema it validates with
  // (w23-routine/333).
  const elements: { type: unknown; props: Record<string, any> }[] = [];
  let schema: { safeParse: (values: unknown) => any } | undefined;
  const react = {
    createElement: (type: unknown, props: Record<string, any> | null) => {
      const element = { type, props: props ?? {} };
      elements.push(element);
      return element;
    },
    useMemo: (fn: () => unknown) => fn(),
    useEffect: () => {},
    useRef: (current: unknown) => ({ current }),
    useState: (initial: unknown) => [
      initial,
      (next: unknown) => stateSets.push(next),
    ],
  };
  const exports: { CreateLedgerScreen?: () => void } = {};
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(
        path.join(__dirname, "../create-ledger-screen.tsx"),
        "utf8",
      ),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React,
        },
      },
    ).outputText,
    {
      exports,
      React: react,
      require(id: string): any {
        if (id === "react") return react;
        if (id === "react-native")
          return {
            Platform: { OS: "ios" },
            StyleSheet: { create: (x: unknown) => x },
            TextInput: "TextInput",
            useWindowDimensions: () => ({ fontScale: 1 }),
          };
        if (id === "react-native-safe-area-context") return {};
        if (id === "expo-router")
          return {
            Stack: { Screen: "Screen" },
            router: {
              dismissTo: () => {
                savedAtNavigate = leavingSaved?.current;
                events.push("navigate");
              },
            },
          };
        if (id === "zod") return require("zod");
        if (id === "@hookform/resolvers/zod")
          return {
            zodResolver: (given: typeof schema) => {
              schema = given;
              return null;
            },
          };
        if (id === "react-hook-form")
          return {
            Controller: "Controller",
            useForm: () => ({
              handleSubmit: (fn: (values: unknown) => Promise<void>) => {
                submit = () =>
                  fn({
                    name: "new",
                    description: "",
                    private: true,
                    ...values,
                  });
                return submit;
              },
              setError: (field: string, error?: { message?: string }) => {
                formErrors[field] = error?.message;
                events.push(`form-error:${field}`);
              },
              setValue: () => {},
              getFieldState: () => ({ isDirty: false }),
              trigger: async () => true,
              watch: (field?: string) =>
                field === undefined
                  ? {
                      name: "new",
                      description: "",
                      private: true,
                      template: "STARTER",
                      currency: "USD",
                    }
                  : "new",
              formState: { errors: {}, isSubmitting: false },
            }),
          };
        if (id === "@/generated-graphql/graphql")
          return {
            LedgerTemplate: { Sample: "SAMPLE" },
            useCreateLedgerMutation: () => [
              async ({ variables }: { variables: object }) => {
                // Copied out of the sandbox's realm, so deep equality holds.
                sent.push({
                  document: "CreateLedger",
                  variables: { ...variables },
                });
                if (refusal) throw refusal;
                events.push("created");
                return { data: { createLedger: created } };
              },
              { loading: false },
            ],
            useCreateLedgerInCurrencyMutation: () => [
              async ({ variables }: { variables: object }) => {
                sent.push({
                  document: "CreateLedgerInCurrency",
                  variables: { ...variables },
                });
                if (olderServer)
                  throw new Error(
                    'Unknown argument "currency" on field "Mutation.createLedger".',
                  );
                events.push("created");
                return { data: { createLedger: created } };
              },
              { loading: false },
            ],
          };
        if (id === "expo-localization")
          return {
            getLocales: () => [{ currencyCode: "USD", regionCode: "US" }],
          };
        if (id === "@/common/clean-free-text") return freeText;
        if (id === "@/common/graphql-unsupported") return unsupported;
        if (id === "@/common/hooks/use-current-user")
          return { useSavedDefaultCurrency: () => null };
        if (id === "./ledger-currency") return currency;
        if (id in editorLockModules)
          return editorLockModules[id as keyof typeof editorLockModules];
        if (id === "@/common/ledger-directory/ledger-directory-provider")
          return {
            useLedgerDirectory: () => ({
              ledgers: [],
              loading: false,
              refresh: async (value: unknown) => {
                expect(value).toEqual(created);
                events.push("refresh-start");
                if (refreshHangs) await new Promise(() => undefined);
                await Promise.resolve();
                events.push("refresh-settled");
                if (refreshFails) throw new Error("offline");
              },
            }),
          };
        if (id === "./revalidate-on-edit")
          return require("../revalidate-on-edit");
        if (id === "../plan-screen/plan-card")
          return { planKey: (tier: string) => tier };
        if (id === "../plan-screen/use-plan-offer")
          return {
            usePlanOffer: () => ({
              offers: async (limitOwner: string) => {
                offersAsked.push(limitOwner);
                return offered;
              },
              openPlans: () => events.push("plans"),
            }),
          };
        if (id === "@/components/button") return { Button: "Button" };
        if (id === "@/common/hooks/use-toast")
          return {
            useToast: () => ({ showToast: () => events.push("toast") }),
          };
        if (id === "@/common/hooks/use-is-here")
          return { useIsHere: () => () => here };
        if (id === "@/common/hooks/use-unsaved-changes-guard")
          return {
            useUnsavedChangesGuard: (
              _dirty: boolean,
              saved: { current: boolean },
            ) => {
              leavingSaved = saved;
            },
          };
        if (id === "@/common/content-column") return { contentColumn: {} };
        if (id === "@/components/inline-error")
          return { InlineError: () => null };
        if (id === "@/common/hooks/use-focused-field-in-view")
          return { useFocusedFieldInView: () => ({}) };
        if (id === "@/common/hooks/use-theme-style")
          return { useThemeStyle: () => ({}) };
        if (id === "@/common/hooks/use-translations")
          return {
            useTranslations: () => ({
              t: (key: string, params?: object) =>
                params ? `${key} ${JSON.stringify(params)}` : key,
            }),
          };
        if (id === "@/common/theme")
          return { useTheme: () => ({ colorTheme: {} }) };
        if (id === "@/common/vars")
          return { ledgerVar: () => events.push("select") };
        if (id === "@/common/theme/switch-colors")
          return { switchTrackProps: () => ({}) };
        if (id === "@/common/rtl") return {};
        if (id === "@/common/number-utils") return numberUtils;
        if (id === "@expo/vector-icons") return { Ionicons: () => null };
        if (id === "./ledger-name") return names;
        throw new Error(`Unexpected dependency: ${id}`);
      },
    },
  );
  exports.CreateLedgerScreen!();
  return {
    submit,
    events,
    sent,
    offersAsked,
    stateSets,
    formErrors,
    savedAtNavigate: () => savedAtNavigate,
    leavingSaved: () => leavingSaved?.current,
    schema: () => schema!,
    // The props of the input a field's Controller renders.
    input: (name: string) => {
      const controller = elements.find(
        (element) =>
          element.type === "Controller" && element.props.name === name,
      )!;
      return controller.props.render({
        field: { value: "", onChange: () => {}, onBlur: () => {} },
      }).props;
    },
  };
}

describe("ledger creation directory refresh", () => {
  for (const fails of [false, true]) {
    it(`waits for directory refresh before navigation; refresh failure=${fails} does not offer a duplicate creation`, async () => {
      const { submit, events } = screen(fails);
      await submit();
      expect(events).toEqual([
        "created",
        "refresh-start",
        "refresh-settled",
        "select",
        "navigate",
      ]);
    });
  }

  // w23-routine/556: the ledger exists, but the read of the list never came
  // back, and the form took neither Create nor Back again.
  it("opens the new ledger at the limit when the refresh gets no answer", async () => {
    reset();
    const { submit, events, savedAtNavigate } = screen(false, true, {
      refreshHangs: true,
    });
    const created = submit();
    await pass(9_900);
    expect(events).toEqual(["created", "refresh-start"]);
    await pass(200);
    await created;
    expect(events.slice(2)).toEqual(["select", "navigate"]);
    expect(savedAtNavigate()).toBe(true);
  });

  // A sign-out takes the screen away while the refresh waits.
  it("opens nothing at the limit when the user has left", async () => {
    reset();
    const { submit, events } = screen(false, false, { refreshHangs: true });
    const created = submit();
    await pass(10_100);
    await created;
    expect(events.slice(2)).toEqual(["toast"]);
  });

  // w21/579: the user went Back while the create ran. The ledger exists, and
  // that is all the toast says; nothing is switched and nothing is popped.
  it("only toasts when the user left meanwhile", async () => {
    const { submit, events } = screen(false, false);
    await submit();
    expect(events).toEqual([
      "created",
      "refresh-start",
      "refresh-settled",
      "toast",
    ]);
  });

  // w23-routine/332: Back asks before a changed New ledger is dropped; the
  // create's own navigation is not a discard, so it is marked saved first.
  it("tells the unsaved-changes guard a create is leaving saved before it navigates", async () => {
    const { submit, events, savedAtNavigate, leavingSaved } = screen(false);
    expect(leavingSaved()).toBe(false);
    await submit();
    expect(events[events.length - 1]).toBe("navigate");
    expect(savedAtNavigate()).toBe(true);
  });

  it("keeps asking after a failed create", async () => {
    const { submit, events, leavingSaved } = screen(false, true, {
      values: { template: "STARTER", currency: "EUR" },
      olderServer: true,
    });
    await submit();
    expect(events).toEqual(["form-error:currency"]);
    expect(leavingSaved()).toBe(false);
  });
});

// w3-routine/m62: only a non-USD Starter sends the document that declares `currency`;
// everything else is the CreateLedger request installed apps already send.
describe("ledger creation currency", () => {
  it("sends CreateLedger unchanged for a USD Starter", async () => {
    const { submit, sent } = screen(false);
    await submit();
    expect(sent).toEqual([
      {
        document: "CreateLedger",
        variables: { name: "new", private: true, description: undefined },
      },
    ]);
  });

  it("sends CreateLedgerInCurrency for another currency", async () => {
    const { submit, sent, events } = screen(false, true, {
      values: { template: "STARTER", currency: "EUR" },
    });
    await submit();
    expect(sent).toEqual([
      {
        document: "CreateLedgerInCurrency",
        variables: {
          name: "new",
          private: true,
          description: undefined,
          currency: "EUR",
        },
      },
    ]);
    expect(events[0]).toBe("created");
  });

  it("keeps a Sample on CreateLedger whatever the hidden currency says", async () => {
    const { submit, sent } = screen(false, true, {
      values: { template: "SAMPLE", currency: "EUR" },
    });
    await submit();
    expect(sent).toEqual([
      {
        document: "CreateLedger",
        variables: {
          name: "new",
          private: true,
          description: undefined,
          template: "SAMPLE",
        },
      },
    ]);
  });

  it("says so on the field when an older server refuses the currency", async () => {
    const { submit, events } = screen(false, true, {
      values: { template: "STARTER", currency: "EUR" },
      olderServer: true,
    });
    await submit();
    expect(events).toEqual(["form-error:currency"]);
  });
});

// w23-routine/333: maxLength counted UTF-16 units, so a paste of 1,100 emoji
// kept 1,024 of them; the form and the server count characters up to 2,048.
describe("a ledger description", () => {
  const values = (description: string) => ({
    name: "new",
    description,
    private: true,
    template: "STARTER",
    currency: "USD",
  });
  const problems = (description: string) => {
    const result = screen(false).schema().safeParse(values(description));
    return result.success
      ? []
      : result.error.issues.map(
          (issue: { path: string[]; message: string }) =>
            `${issue.path.join(".")}: ${issue.message}`,
        );
  };

  it("is not cut by a UTF-16 maxLength on the input", () => {
    const props = screen(false).input("description");
    expect(props.accessibilityLabel).toBe("createLedgerDescription");
    expect(props.maxLength).toBe(undefined);
  });

  // w23-routine/502: Create before a Pinyin word was chosen sent the
  // keyboard's U+2006.
  it("is sent without the gaps of a Pinyin word still being typed", async () => {
    const { submit, sent } = screen(false, true, {
      values: {
        template: "STARTER",
        currency: "USD",
        description: " jia\u2006ting 2026 ",
      },
    });
    await submit();
    expect(sent[0].variables).toEqual({
      name: "new",
      private: true,
      description: "jiating 2026",
    });
  });

  it("passes at 2,048 characters, emoji and other astral ones counting once", () => {
    expect(problems("😀".repeat(1100))).toEqual([]);
    expect(problems("😀".repeat(2048))).toEqual([]);
    expect(problems("a".repeat(1900) + "𠀀".repeat(148))).toEqual([]);
    expect(problems("a".repeat(2048))).toEqual([]);
  });

  it("shows the field's error past 2,048 characters, which blocks Create", () => {
    const error = ["description: createLedgerDescriptionMaxLength"];
    expect(problems("😀".repeat(2049))).toEqual(error);
    expect(problems("a".repeat(2047) + "😀😀")).toEqual(error);
    expect(problems("a".repeat(2049))).toEqual(error);
  });
});

// ADR 001 D14: the ledger limit is the requester's own plan's, so a refusal
// opens the plan sheet when a purchase in this app would lift it.
describe("a ledger refused past the plan's limit", () => {
  const limit = Object.assign(
    new Error("Resource limit reached: Ledger (limit 1)"),
    {
      graphQLErrors: [
        {
          extensions: {
            code: "RESOURCE_LIMIT_REACHED",
            limitOwner: "REQUESTER",
            limit: 1,
            tier: "FREE",
          },
        },
      ],
    },
  );

  it("offers the plan sheet when a purchase would lift the requester's limit", async () => {
    const { submit, events, offersAsked, stateSets } = screen(false, true, {
      refusal: limit,
      offered: true,
    });
    await submit();
    expect(offersAsked).toEqual(["REQUESTER"]);
    expect(events).toEqual(["form-error:root"]);
    // Cleared as the create starts, then set with the refusal.
    expect(stateSets).toEqual([false, true]);
  });

  it("shows the refusal alone when nothing here would lift it", async () => {
    const { submit, events, stateSets } = screen(false, true, {
      refusal: limit,
    });
    await submit();
    expect(events).toEqual(["form-error:root"]);
    expect(stateSets).toEqual([false, false]);
  });

  it("names the plan and its limit (w7/m7/t002)", async () => {
    const { submit, formErrors } = screen(false, true, { refusal: limit });
    await submit();
    expect(formErrors.root).toBe(
      `createLedgerPlanLimit ${JSON.stringify({ plan: "FREE", limit: "1" })}`,
    );
  });

  // w7/013: the limit followed the device's locale (`toLocaleString()`)
  // while the plan sheet it offers follows the app's language.
  it("writes the limit as the app's language does", async () => {
    const atThousand = Object.assign(new Error("Resource limit reached"), {
      graphQLErrors: [
        {
          extensions: {
            code: "RESOURCE_LIMIT_REACHED",
            limitOwner: "REQUESTER",
            limit: 1000,
            tier: "PRO",
          },
        },
      ],
    });
    const written: [string, string][] = [
      ["en", "1,000"],
      ["de", "1.000"],
      ["fa", "۱٬۰۰۰"],
    ];
    try {
      for (const [language, limit] of written) {
        setNumberLocale(language);
        const { submit, formErrors } = screen(false, true, {
          refusal: atThousand,
        });
        await submit();
        expect(formErrors.root).toBe(
          `createLedgerPlanLimit ${JSON.stringify({ plan: "PRO", limit })}`,
        );
      }
    } finally {
      setNumberLocale("en");
    }
  });

  it("states the limit alone when the refusal names no plan", async () => {
    const bare = Object.assign(new Error("Resource limit reached"), {
      graphQLErrors: [{ extensions: { code: "RESOURCE_LIMIT_REACHED" } }],
    });
    const { submit, formErrors } = screen(false, true, { refusal: bare });
    await submit();
    expect(formErrors.root).toBe("createLedgerTierLimit");
  });

  it("asks nothing for a refusal no purchase lifts", async () => {
    const { submit, offersAsked, stateSets } = screen(false, true, {
      refusal: new Error("A ledger with this name already exists"),
      offered: true,
    });
    await submit();
    expect(offersAsked).toEqual([]);
    expect(stateSets).toEqual([false]);
  });
});
