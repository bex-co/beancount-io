import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { setNumberLocale } from "../../../common/number-locale";
import * as numberUtils from "../../../common/number-utils";
import { settleWithin } from "../../../common/settle-within";
import * as planOffers from "../plan-sheet/plan-offers";

/**
 * w7/011: what a limit refusal reads to decide whether it offers the plan
 * sheet. Runs the real `usePlanOffer` with React, the router and Apollo
 * stubbed. A refusal reads the billing-only `PlanOffer` document past the
 * cache, never the full `PlanSheet`, and a collaborator's refusal reads
 * nothing once the signed-in account is cached.
 */
type Offers = (
  limitOwner: planOffers.LimitOwner,
  ledgerId?: string | null,
) => Promise<boolean>;

function transpile(file: string): string {
  return ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
}

/** A free account on a server whose App Store switch is on. */
const freePlan = (stripeRenews = false) => ({
  data: {
    userProfile: { id: "u1", tier: "FREE" },
    subscriptionStatus: { billing: { stripeRenews, store: null } },
    featureFlags: { appStorePurchase: true },
  },
});

/** The server's answer to a document it does not know. */
const rejected = () =>
  Object.assign(new Error("Response not successful"), {
    graphQLErrors: [],
    networkError: {
      statusCode: 400,
      result: {
        errors: [
          {
            message: 'Cannot query field "billing" on type "Subscription".',
            extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
          },
        ],
      },
    },
  });

/** Each query sent, as `<operation> <fetch policy>`. */
let sent: string[] = [];
/** What the cache holds for `CurrentUser`. */
let cachedUser: {
  userProfile: { id: string; username: string | null } | null;
} | null = null;
let planAnswer: () => Promise<unknown> = async () => freePlan();
/** The owner's limit `ledgerOwnerLimit` reads from any refusal. */
let ownerLimit: number | null = null;
/** Each dialog's message. */
let alerted: string[] = [];

const client = {
  readQuery: ({ query }: { query: string }) =>
    query === "CurrentUser" ? cachedUser : null,
  query: async ({
    query,
    fetchPolicy,
  }: {
    query: string;
    fetchPolicy?: string;
  }) => {
    sent.push(`${query} ${fetchPolicy ?? "cache-first"}`);
    if (query === "PlanOffer") return planAnswer();
    if (query === "CurrentUser") {
      return { data: { userProfile: { id: "u1", username: "alice" } } };
    }
    throw new Error(`unexpected query ${query}`);
  },
};

function loadPlanOffer(): {
  offers: Offers;
  offerEntryLimit: (error: unknown, ledgerId: string) => Promise<string>;
} {
  const exports: Record<string, any> = {};
  const modules: Record<string, unknown> = {
    react: {
      useCallback: <T>(callback: T) => callback,
      useEffect: () => undefined,
      useState: <T>(initial: T) => [initial, () => undefined],
    },
    "react-native": {
      Alert: {
        alert: (_title: string, message: string) => alerted.push(message),
      },
      Platform: { OS: "ios" },
    },
    "@apollo/client": { useApolloClient: () => client },
    "expo-router": { useRouter: () => ({ push: () => undefined }) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, params?: Record<string, string>) =>
          params ? `${key} ${params.limit}` : key,
      }),
    },
    "@/common/ledger-refusal": { ledgerOwnerLimit: () => ownerLimit },
    "@/common/number-utils": numberUtils,
    "@/common/settle-within": { settleWithin },
    "@/common/server-url-validation": { isOfficialServerUrl: () => true },
    "@/common/vars": {
      getServerUrl: () => "https://beancount.io/",
      sessionVar: () => ({ userId: "u1" }),
    },
    "@/generated-graphql/graphql": {
      CurrentUserDocument: "CurrentUser",
      PlanOfferDocument: "PlanOffer",
    },
    "./plan-sheet/plan-offers": planOffers,
  };
  vm.runInNewContext(
    transpile(path.join(__dirname, "..", "use-plan-offer.ts")),
    {
      exports,
      setTimeout,
      clearTimeout,
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
        return modules[id];
      },
    },
  );
  return exports.usePlanOffer();
}

const loadOffers = (): Offers => loadPlanOffer().offers;

beforeEach(() => {
  sent = [];
  cachedUser = null;
  planAnswer = async () => freePlan();
  ownerLimit = null;
  alerted = [];
});

describe("a limit refusal's plan read", () => {
  it("reads the billing-only document past the cache for the owner's own ledger", async () => {
    cachedUser = { userProfile: { id: "u1", username: "alice" } };
    expect(await loadOffers()("LEDGER_OWNER", "alice/books")).toBe(true);
    expect(sent).toEqual(["PlanOffer no-cache"]);
  });

  it("answers a collaborator's refusal from the cached account, reading nothing", async () => {
    cachedUser = { userProfile: { id: "u1", username: "alice" } };
    expect(await loadOffers()("LEDGER_OWNER", "bob/books")).toBe(false);
    expect(sent).toEqual([]);
  });

  it("reads nothing for an account cached without a username", async () => {
    cachedUser = { userProfile: { id: "u1", username: null } };
    expect(await loadOffers()("LEDGER_OWNER", "alice/books")).toBe(false);
    expect(sent).toEqual([]);
  });

  it("reads the account beside the plan when the cache does not hold it", async () => {
    const offers = loadOffers();
    expect(await offers("LEDGER_OWNER", "alice/books")).toBe(true);
    expect(sent).toEqual(["PlanOffer no-cache", "CurrentUser cache-first"]);

    sent = [];
    expect(await offers("LEDGER_OWNER", "bob/books")).toBe(false);
    expect(sent).toEqual(["PlanOffer no-cache", "CurrentUser cache-first"]);
  });

  it("reads the plan alone for the requester's own limit", async () => {
    expect(await loadOffers()("REQUESTER")).toBe(true);
    expect(sent).toEqual(["PlanOffer no-cache"]);
  });

  it("offers nothing while Stripe renews the plan", async () => {
    planAnswer = async () => freePlan(true);
    expect(await loadOffers()("REQUESTER")).toBe(false);
  });

  it("offers nothing, and reads nothing more, when the server rejects the document", async () => {
    planAnswer = async () => {
      throw rejected();
    };
    expect(await loadOffers()("REQUESTER")).toBe(false);
    expect(sent).toEqual(["PlanOffer no-cache"]);
  });
});

// w7/013: the owner's dialog wrote the limit in the device's locale while
// the plan sheet it opens writes it in the app's language.
describe("the owner's limit dialog", () => {
  afterEach(() => setNumberLocale("en"));

  it("writes the limit as the app's language does", async () => {
    cachedUser = { userProfile: { id: "u1", username: "alice" } };
    ownerLimit = 1000;
    const written: [string, string][] = [
      ["en", "1,000"],
      ["de", "1.000"],
      ["fa", "۱٬۰۰۰"],
    ];
    for (const [language, limit] of written) {
      setNumberLocale(language);
      const message = `ledgerOwnLimitReached ${limit}`;
      expect(
        await loadPlanOffer().offerEntryLimit(new Error("x"), "alice/books"),
      ).toBe(message);
      expect(alerted.pop()).toBe(message);
    }
  });
});
