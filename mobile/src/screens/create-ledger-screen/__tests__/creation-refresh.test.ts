import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { ApolloError } from "@apollo/client";
import * as names from "../ledger-name";
import * as currency from "../ledger-currency";
import { createLedgerWrite } from "../create-ledger-write";
import * as freeText from "../../../common/clean-free-text";
import * as errorCodes from "../../../common/graphql-error-codes";
import * as unsupported from "../../../common/graphql-unsupported";
import * as refusals from "../../../common/ledger-refusal";
import {
  editorLockModules,
  pass,
  reset,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { setNumberLocale } from "../../../common/number-locale";
import * as numberUtils from "../../../common/number-utils";

type Values = {
  name?: string;
  private?: boolean;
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
    // The arguments of `createLedger` that the server does not have.
    lacks = [] as string[],
    // What each create in turn throws instead of answering; then they answer.
    failures = [] as unknown[],
    // Whether the plan sheet is offered for a refusal.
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
  // Every request, its `requestId` apart: that is new for each ledger.
  const sent: { document: string; variables: unknown }[] = [];
  const ids: (string | undefined)[] = [];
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
  const server =
    (document: string) =>
    async ({ variables }: { variables: Record<string, unknown> }) => {
      // Copied out of the sandbox's realm, so deep equality holds.
      const { requestId, ...ledger } = variables;
      sent.push({ document, variables: ledger });
      ids.push(requestId as string | undefined);
      const declares = {
        CreateLedger: [] as string[],
        CreateLedgerInCurrency: ["currency"],
        CreateLedgerOnce: ["currency", "requestId"],
      }[document]!;
      const unknown = declares.find((argument) => lacks.includes(argument));
      if (unknown)
        throw new Error(
          `Unknown argument "${unknown}" on field "Mutation.createLedger".`,
        );
      const failure = failures.shift();
      if (failure) throw failure;
      events.push("created");
      return { data: { createLedger: created } };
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
            ...Object.fromEntries(
              ["", "InCurrency", "Once"].map((kind) => [
                `useCreateLedger${kind}Mutation`,
                () => [server(`CreateLedger${kind}`), { loading: false }],
              ]),
            ),
          };
        if (id === "expo-localization")
          return {
            getLocales: () => [{ currencyCode: "USD", regionCode: "US" }],
          };
        if (id === "@/common/clean-free-text") return freeText;
        if (id === "@/common/graphql-unsupported") return unsupported;
        if (id === "@/common/graphql-error-codes") return errorCodes;
        if (id === "@/common/ledger-refusal") return refusals;
        if (id === "./create-ledger-write")
          return {
            useCreateLedgerWrite: (isHere: () => boolean) =>
              createLedgerWrite(isHere, async () => undefined),
          };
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
    ids,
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
      lacks: ["requestId", "currency"],
    });
    await submit();
    expect(events).toEqual(["form-error:currency"]);
    expect(leavingSaved()).toBe(false);
  });
});

// w23-routine/566: each create names itself, so that the same one sent again is
// not a second ledger. w3-routine/m62: a server older than that gets the requests
// it always got, and only a non-USD Starter's declares `currency`.
describe("what a ledger creation sends", () => {
  const common = { name: "new", private: true, description: undefined };
  const cases: [string, Values, object, string][] = [
    [
      "a USD Starter",
      { template: "STARTER", currency: "USD" },
      { currency: undefined },
      "CreateLedger",
    ],
    [
      "a Starter in another currency",
      { template: "STARTER", currency: "EUR" },
      { currency: "EUR" },
      "CreateLedgerInCurrency",
    ],
    [
      "a Sample, whatever the hidden currency says",
      { template: "SAMPLE", currency: "EUR" },
      { template: "SAMPLE", currency: undefined },
      "CreateLedger",
    ],
  ];
  for (const [ledger, values, fields, document] of cases) {
    const once = {
      document: "CreateLedgerOnce",
      variables: { ...common, ...fields },
    };

    it(`is one request with an id for ${ledger}`, async () => {
      const { submit, sent, ids, events } = screen(false, true, { values });
      await submit();
      expect(sent).toEqual([once]);
      expect((ids[0] ?? "").length > 0).toBe(true);
      expect(events[0]).toBe("created");
    });

    it(`is then the request from before the id for ${ledger}, on a server without one`, async () => {
      const { submit, sent, ids, events } = screen(false, true, {
        values,
        lacks: ["requestId"],
      });
      await submit();
      const { currency, ...rest } = once.variables as Record<string, unknown>;
      expect(sent).toEqual([
        once,
        {
          document,
          variables: currency === undefined ? rest : { ...rest, currency },
        },
      ]);
      // Not even an empty `currency`.
      expect("currency" in (sent[1].variables as object)).toBe(
        currency !== undefined,
      );
      expect(ids[1]).toBe(undefined);
      expect(events[0]).toBe("created");
    });
  }

  it("never becomes a USD ledger where the currency is not known", async () => {
    const { submit, sent, events } = screen(false, true, {
      values: { template: "STARTER", currency: "EUR" },
      lacks: ["requestId", "currency"],
    });
    await submit();
    expect(sent.map(({ document }) => document)).toEqual([
      "CreateLedgerOnce",
      "CreateLedgerInCurrency",
    ]);
    expect(events).toEqual(["form-error:currency"]);
  });
});

// w23-routine/566: a create whose answer was lost said "try again", and Create
// again then said that the name exists, about the ledger it had made.
describe("a create without an answer", () => {
  const lost = () =>
    new ApolloError({ networkError: new Error("Network request failed") });
  const coded = (code: string, more: object = {}) =>
    Object.assign(new Error(code), {
      graphQLErrors: [{ message: code, extensions: { code, ...more } }],
    });
  const busy = () => coded("CONFLICT", { requestInProgress: true });

  it("says that it may be there, and is the same request at the next Create", async () => {
    const { submit, sent, ids, events, formErrors } = screen(false, true, {
      failures: [lost()],
    });
    await submit();
    expect(events).toEqual(["form-error:root"]);
    expect(formErrors.root).toBe("createLedgerUnconfirmed");
    await submit();
    expect(events[events.length - 1]).toBe("navigate");
    expect(sent[1]).toEqual(sent[0]);
    expect(ids[1]).toBe(ids[0]);
  });

  it("is another request once any field is changed", async () => {
    const changes = [
      { name: "other" },
      { description: "home" },
      { private: false },
      { template: "SAMPLE" as const },
      { currency: "USD" },
    ];
    for (const change of changes) {
      const values: Values = { template: "STARTER", currency: "EUR" };
      const { submit, ids } = screen(false, true, {
        values,
        failures: [lost(), lost()],
      });
      await submit();
      const first = { ...values };
      Object.assign(values, change);
      await submit();
      expect([change, ids[1] === ids[0]]).toEqual([change, false]);
      // As it was sent first, it is that request again.
      for (const key of Object.keys(change)) delete (values as any)[key];
      Object.assign(values, first);
      await submit();
      expect(ids[2]).toBe(ids[0]);
    }
  });

  it("waits for a first attempt that is still running", async () => {
    const { submit, ids, events } = screen(false, true, {
      failures: [busy(), busy()],
    });
    await submit();
    expect(events[events.length - 1]).toBe("navigate");
    expect(ids.length).toBe(3);
    expect(new Set(ids).size).toBe(1);
  });

  it("says the same when that attempt does not end", async () => {
    const { submit, events, formErrors } = screen(false, true, {
      failures: [busy(), busy(), busy(), busy()],
    });
    await submit();
    expect(events).toEqual(["form-error:root"]);
    expect(formErrors.root).toBe("createLedgerUnconfirmed");
  });

  it("is not what a refusal says", async () => {
    const said = async (failure: unknown) => {
      const { submit, formErrors } = screen(false, true, {
        failures: [failure],
      });
      await submit();
      return formErrors;
    };
    expect(await said(coded("VALIDATION_FAILED"))).toEqual({
      root: "createLedgerGenericError",
    });
    // Read as the plan's limit on ledgers before, for the "LIMIT" in it.
    expect(await said(coded("RATE_LIMITED"))).toEqual({
      root: "ledgerWriteRateLimited",
    });
    expect(
      await said(
        coded("CONFLICT", {
          reasonCode: "LEDGER_NAME_ALREADY_EXISTS",
          field: "name",
        }),
      ),
    ).toEqual({ name: "createLedgerNameConflict" });
  });
});

// w23-routine/576
describe("a ledger name that keeps nothing for the web address", () => {
  const problems = (name: string) => {
    const result = screen(false).schema().safeParse({
      name,
      description: "",
      private: true,
      template: "STARTER",
      currency: "USD",
    });
    return result.success
      ? []
      : result.error.issues.map((issue: { message: string }) => issue.message);
  };

  it("is refused in the form, which blocks Create", () => {
    for (const name of ["가계부", "我的账本", "Счета", "!!!", "___"]) {
      expect(problems(name)).toEqual(["createLedgerNameInvalid"]);
    }
    expect(problems("가계부2026 우리집")).toEqual([]);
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
      currency: undefined,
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
      failures: [limit],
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
      failures: [limit],
    });
    await submit();
    expect(events).toEqual(["form-error:root"]);
    expect(stateSets).toEqual([false, false]);
  });

  it("names the plan and its limit (w7/m7/t002)", async () => {
    const { submit, formErrors } = screen(false, true, { failures: [limit] });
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
          failures: [atThousand],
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
    const { submit, formErrors } = screen(false, true, { failures: [bare] });
    await submit();
    expect(formErrors.root).toBe("createLedgerTierLimit");
  });

  it("asks nothing for a refusal no purchase lifts", async () => {
    const { submit, offersAsked, stateSets } = screen(false, true, {
      failures: [new Error("A ledger with this name already exists")],
      offered: true,
    });
    await submit();
    expect(offersAsked).toEqual([]);
    expect(stateSets).toEqual([false]);
  });
});
