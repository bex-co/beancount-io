import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as cardLoadState from "../../../common/apollo/card-load-state";
import * as graphqlUnsupported from "../../../common/graphql-unsupported";
import * as planCard from "../plan-card";
import * as planOffers from "../plan-sheet/plan-offers";

// w23-routine/364: after a failed first load, Plan's Try again re-read the plan
// document but not `PlanSizeLimits`, which had failed with it. The sheet then
// showed every plan without its "Ledger size" row until the screen was opened
// again. An account that renews through Stripe is offered no plans, so on such
// an account the row cannot be seen on the device: this renders the screen
// with its reads failed and follows one Try again to the sheet it shows.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Read = {
  data?: unknown;
  error?: unknown;
  loading?: boolean;
  refetch: () => Promise<unknown>;
};

// Just enough of React for one component: state survives between renders.
let slots: unknown[] = [];
let cursor = 0;
const react = {
  Fragment: "Fragment",
  useState: (initial: unknown) => {
    const slot = cursor++;
    if (!(slot in slots)) slots[slot] = initial;
    return [
      slots[slot],
      (value: unknown) => {
        slots[slot] = value;
      },
    ];
  },
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

const QUOTAS = ["FREE", "PREMIUM", "GROWTH"].map((tier) => ({
  tier,
  maxLedgers: 3,
  maxCollaboratorsPerLedger: 2,
  maxDirectives: 5000,
  aiCfoTokensMax: 0,
}));
const SIZES = [
  { tier: "FREE", maxRepoSizeKb: 102400 },
  { tier: "PREMIUM", maxRepoSizeKb: 1048576 },
  { tier: "GROWTH", maxRepoSizeKb: 5242880 },
];
const PLAN = {
  userProfile: { tier: "FREE" },
  subscriptionStatus: {
    billing: { source: "NONE", store: null },
    subscriptions: [],
  },
  allTierQuotas: QUOTAS,
  featureFlags: [],
};
const SIZE_DATA = { allTierQuotas: SIZES };
const networkFailure = () => new Error("Network request failed");
// How Apollo reports a server that rejects the document as invalid.
const refusal = {
  message: "Response not successful: Received status code 400",
  graphQLErrors: [],
  networkError: {
    statusCode: 400,
    result: {
      errors: [
        {
          message: 'Cannot query field "maxRepoSizeKb" on type "TierQuota".',
          extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
        },
      ],
    },
  },
};

let reads: Record<string, Read>;
let refetched: string[];
let PlanScreen: () => Node;

/** A read that failed in transit; its refetch answers with `answer`. */
function failedRead(
  name: string,
  answer: () => Promise<unknown> = async () => undefined,
): Read {
  return {
    data: undefined,
    error: networkFailure(),
    loading: false,
    refetch: () => {
      refetched.push(name);
      return answer();
    },
  };
}

function load(): void {
  slots = [];
  refetched = [];
  const query = (name: string) => () => reads[name] ?? { refetch: stub };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      Platform: { OS: "ios" },
      ScrollView: "ScrollView",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@apollo/client": { useReactiveVar: () => "en" },
    "@/common/apollo/card-load-state": cardLoadState,
    "@/common/graphql-unsupported": graphqlUnsupported,
    "@/common/hooks": { useThemeStyle: () => ({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/generated-graphql/graphql": {
      usePlanScreenQuery: query("PlanScreen"),
      usePlanSheetQuery: query("PlanSheet"),
      usePlanSizeLimitsQuery: query("PlanSizeLimits"),
      usePlanStoreBillingChangeQuery: query("PlanStoreBillingChange"),
      usePlanStoreBillingQuery: query("PlanStoreBilling"),
      usePlanStoreStatusQuery: query("PlanStoreStatus"),
      useSubscriptionStatusQuery: query("SubscriptionStatus"),
    },
    "./pays-twice": { paysTwice: () => null },
    "./store-billing-problem": { storeBillingProblem: () => null },
    "./plan-card": planCard,
    "./plan-sheet/plan-offers": planOffers,
    "./plan-sheet/plan-sheet": {
      PlanSheet: "PlanSheet",
      ManageSubscriptionButton: "ManageSubscriptionButton",
    },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "plan-screen.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => (id in modules ? modules[id] : stub),
  });
  PlanScreen = exports.PlanScreen;
}

function render(): Node {
  cursor = 0;
  return PlanScreen();
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}
const retryOf = (tree: Node): Node => findAll(tree, "CardLoadFailure")[0];
const sheetOf = (tree: Node): Node | undefined => findAll(tree, "PlanSheet")[0];
/** The rows the sheet draws under one plan. */
const rowsOf = (sheet: Node, tier: string): string[] =>
  planOffers
    .quotaRows(
      sheet.props.data.quotas.find(
        (quota: { tier: string }) => quota.tier === tier,
      ),
    )
    .map(({ labelKey }) => labelKey);

describe("Plan's Try again after a failed first load", () => {
  beforeEach(() => {
    reads = {};
    load();
  });

  it("re-reads the plan sizes with the plan", async () => {
    reads.PlanScreen = failedRead("PlanScreen");
    reads.PlanSizeLimits = failedRead("PlanSizeLimits");
    await retryOf(render()).props.onRetry();
    expect([...refetched].sort()).toEqual(["PlanScreen", "PlanSizeLimits"]);
  });

  it("shows the sheet once the sizes are in, with each plan's Ledger size row", async () => {
    let answerSizes = (): void => undefined;
    reads.PlanScreen = failedRead("PlanScreen");
    reads.PlanSizeLimits = failedRead(
      "PlanSizeLimits",
      () =>
        new Promise((resolve) => {
          answerSizes = () => resolve(undefined);
        }),
    );
    const retry = retryOf(render()).props.onRetry();

    // The plan lands first: the sheet waits for the sizes, as on a first load.
    reads.PlanScreen = { data: PLAN, loading: false, refetch: stub };
    const early = render();
    expect(findAll(early, "CardLoadFailure").length).toBe(0);
    expect(sheetOf(early)).toBe(undefined);

    reads.PlanSizeLimits = {
      data: SIZE_DATA,
      loading: false,
      refetch: stub,
    };
    answerSizes();
    await retry;
    const sheet = sheetOf(render());
    expect(sheet === undefined).toBe(false);
    expect(rowsOf(sheet!, "PREMIUM")).toEqual([
      "planRowLedgers",
      "planRowCollaborators",
      "planRowEntries",
      "planRowLedgerSize",
      "planRowAiTokens",
    ]);
    expect(
      sheet!.props.data.quotas.map(
        (quota: { maxRepoSizeKb?: number }) => quota.maxRepoSizeKb,
      ),
    ).toEqual([102400, 1048576, 5242880]);
  });

  it("shows the sheet without the size row when the sizes fail again", async () => {
    reads.PlanScreen = failedRead("PlanScreen");
    reads.PlanSizeLimits = failedRead("PlanSizeLimits", async () => {
      throw networkFailure();
    });
    const retry = retryOf(render()).props.onRetry();
    let rejection: unknown = null;
    await retry.catch((error: unknown) => {
      rejection = error;
    });
    expect(rejection === null).toBe(false);

    reads.PlanScreen = { data: PLAN, loading: false, refetch: stub };
    const sheet = sheetOf(render());
    expect(sheet === undefined).toBe(false);
    expect(rowsOf(sheet!, "PREMIUM")).toEqual([
      "planRowLedgers",
      "planRowCollaborators",
      "planRowEntries",
      "planRowAiTokens",
    ]);
  });

  it("leaves sizes it already has alone", async () => {
    reads.PlanScreen = failedRead("PlanScreen");
    reads.PlanSizeLimits = {
      data: SIZE_DATA,
      loading: false,
      refetch: failedRead("PlanSizeLimits").refetch,
    };
    await retryOf(render()).props.onRetry();
    expect(refetched).toEqual(["PlanScreen"]);
  });

  it("does not ask a server that refused the sizes again", async () => {
    reads.PlanScreen = failedRead("PlanScreen");
    reads.PlanSizeLimits = {
      ...failedRead("PlanSizeLimits"),
      error: refusal,
    };
    await retryOf(render()).props.onRetry();
    expect(refetched).toEqual(["PlanScreen"]);
  });
});

/**
 * w7/m9/t014: the cycle a scheduled store change moves to comes from
 * `PlanStoreBillingChange`, which a server may reject; the screen then reads
 * `PlanStoreBilling`, and the card names the tier alone.
 */
describe("the plan card's scheduled store change", () => {
  const storePlan = {
    provider: "APP_STORE",
    productId: "io.beancount.growth.yearly",
    tier: "GROWTH",
    interval: "year",
    accessEndsAt: "2026-12-12T12:00:00.000Z",
    willRenew: true,
    scheduledChange: { tier: "GROWTH" },
  };
  const onStore = {
    ...PLAN,
    userProfile: { tier: "GROWTH" },
    subscriptionStatus: {
      subscriptions: [],
      billing: { source: "APP_STORE", stripeRenews: false, store: storePlan },
    },
  };
  const billingRead = (scheduledChange?: unknown) => ({
    subscriptionStatus: {
      billing: {
        duplicateBilling: false,
        stripeRenews: false,
        store: {
          provider: "APP_STORE",
          productId: storePlan.productId,
          status: "ACTIVE",
          ...(scheduledChange !== undefined && { scheduledChange }),
        },
      },
    },
  });
  const cardOf = (tree: Node) =>
    findAllByName(tree, "PlanDetails")[0]?.props.card;

  beforeEach(() => {
    reads = {
      PlanScreen: { data: onStore, loading: false, refetch: stub },
      PlanSizeLimits: { data: SIZE_DATA, loading: false, refetch: stub },
    };
    load();
  });

  it("waits for the billing read, then names the cycle", () => {
    reads.PlanStoreBillingChange = { loading: true, refetch: stub };
    expect(cardOf(render())).toBe(undefined);

    reads.PlanStoreBillingChange = {
      data: billingRead({ tier: "GROWTH", interval: "month" }),
      loading: false,
      refetch: stub,
    };
    expect(cardOf(render()).status).toEqual({
      key: "planChangesToOn",
      date: storePlan.accessEndsAt,
      planKey: "planGrowth",
      cycleKey: "planMonthly",
    });
  });

  it("names the tier alone once a server rejects the document", () => {
    reads.PlanStoreBillingChange = {
      error: refusal,
      loading: false,
      refetch: stub,
    };
    reads.PlanStoreBilling = {
      data: billingRead(),
      loading: false,
      refetch: stub,
    };
    expect(cardOf(render()).status).toEqual({
      key: "planChangesToOn",
      date: storePlan.accessEndsAt,
      planKey: "planGrowth",
    });
  });
});

/** Elements of a function component, by its name. */
function findAllByName(node: unknown, name: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  const own =
    typeof el.type === "function" && (el.type as { name: string }).name === name
      ? [el]
      : [];
  return own.concat(
    ...(el.children ?? []).map((child) => findAllByName(child, name)),
  );
}
