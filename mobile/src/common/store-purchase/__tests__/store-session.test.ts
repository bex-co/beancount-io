import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import type {
  PurchaseFlow,
  PurchaseFlowOptions,
  PurchaseFlowPurchase,
} from "expo-iap";
import * as refreshNamedQueries from "../../apollo/refresh-named-queries";
import * as purchaseRules from "../purchase-rules";
import { STORE_PLANS, type StorePlan } from "../store-catalog";

/**
 * The signed-in session of `store-purchases.ts` (ADR 001 D7): it connects to
 * the store, confirms what an earlier launch left unfinished, and finishes a
 * purchase only after `confirmStorePurchase` grants it. Runs the real session
 * on `expo-iap`'s real purchase flow core, with the store's native calls, React
 * and Apollo stubbed.
 */
type CreatePurchaseFlow = <P extends PurchaseFlowPurchase>(
  options: PurchaseFlowOptions<P>,
) => PurchaseFlow<P>;

function transpile(file: string): string {
  return ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
}

function loadPurchaseFlowCore(): CreatePurchaseFlow {
  const loaded = { exports: {} as { createPurchaseFlow?: CreatePurchaseFlow } };
  new Function(
    "module",
    "exports",
    transpile(require.resolve("expo-iap/build/purchase-flow-core.js")),
  )(loaded, loaded.exports);
  if (!loaded.exports.createPurchaseFlow) {
    throw new Error("expo-iap's purchase flow core moved");
  }
  return loaded.exports.createPurchaseFlow;
}

const createCore = loadPurchaseFlowCore();

interface TestPurchase extends PurchaseFlowPurchase {
  purchaseToken: string;
}

const applePurchase = (
  id: string,
  productId = "io.beancount.premium.monthly",
): TestPurchase => ({
  id,
  productId,
  purchaseState: "purchased",
  purchaseToken: `jws-${id}`,
  store: "apple",
  quantity: 1,
  transactionDate: 1_765_000_000_000,
});

const playPurchase = (id: string, isAcknowledgedAndroid = false) => ({
  id,
  productId: "premium",
  purchaseState: "purchased",
  purchaseToken: `token-${id}`,
  store: "google",
  quantity: 1,
  isAcknowledgedAndroid,
  transactionDate: 1_765_000_000_000,
});

/** What one launch's store and server did, in order. */
let events: string[] = [];
/** The operation names each refetch asked for. */
let refetches: string[][] = [];
/** StoreKit's unfinished transactions and the store's current purchases. */
let pendingIOS: TestPurchase[] = [];
let available: TestPurchase[] = [];
let grantsPlan = true;
/** What `confirmStorePurchase` throws instead of answering, if anything. */
let confirmFailure: unknown = null;
/** What StoreKit's purchase request returns. */
let requested: TestPurchase | null = null;
/** Holds a store or server call, by its event name, until it is released. */
let holds: Record<string, Promise<void> | undefined> = {};
let flow: PurchaseFlow<TestPurchase> | null = null;
let stop: (() => void) | undefined;

const client = {
  mutate: async ({
    mutation,
    variables,
    fetchPolicy,
  }: {
    mutation: string;
    variables: {
      input: { signedTransaction?: string; purchaseToken?: string };
    };
    fetchPolicy: string;
  }) => {
    const { signedTransaction, purchaseToken } = variables.input;
    events.push(
      `${mutation} ${signedTransaction ?? purchaseToken} ${fetchPolicy}`,
    );
    if (confirmFailure) throw confirmFailure;
    return {
      data: {
        confirmStorePurchase: {
          grantsPlan,
          status: grantsPlan ? "ACTIVE" : "ON_HOLD",
        },
      },
    };
  },
  refetchQueries: async ({ include }: { include: string[] }) => {
    refetches.push(include);
  },
  query: async ({ query }: { query: string }) => {
    events.push(query);
    await holds.identity;
    return {
      data: {
        storeBillingIdentity: {
          appleAppAccountToken: "token",
          googleObfuscatedAccountId: "account",
        },
      },
    };
  },
};

function loadSession(platform: "ios" | "android") {
  const exports: Record<string, any> = {};
  const makeVar = <T>(initial: T) => {
    let value = initial;
    return (...next: T[]) => {
      if (next.length) value = next[0];
      return value;
    };
  };
  const modules: Record<string, unknown> = {
    react: {
      // The effect runs at once; its cleanup is the sign-out.
      useEffect: (effect: () => (() => void) | undefined) => {
        stop = effect();
      },
    },
    "react-native": { Platform: { OS: platform } },
    "@apollo/client": { makeVar, useApolloClient: () => client },
    "expo-iap": {
      createPurchaseFlow: (options: PurchaseFlowOptions<TestPurchase>) => {
        flow = createCore<TestPurchase>({
          ...options,
          finishTransaction: async ({ purchase }) => {
            events.push(`finish ${purchase.id}`);
          },
          getAvailablePurchases: async () => available,
          getPendingTransactionsIOS:
            platform === "ios" ? async () => pendingIOS : undefined,
        });
        return flow;
      },
      initConnection: async () => {
        events.push("connect");
        await holds.connect;
        return true;
      },
      endConnection: async () => {
        events.push("disconnect");
      },
      requestPurchase: async ({
        request,
      }: {
        request: { apple?: { sku: string } };
      }) => {
        events.push(`request ${request.apple?.sku}`);
        await holds.request;
        return requested;
      },
      syncIOS: async () => {
        events.push("sync");
        await holds.sync;
      },
      showInAppMessagesAndroid: async () => ({ responseCode: "ok" }),
      subscriptionBillingIssueListener: () => ({ remove() {} }),
    },
    "@/generated-graphql/graphql": {
      ConfirmStorePurchaseDocument: "confirmStorePurchase",
      StorePurchaseIdentityDocument: "storePurchaseIdentity",
    },
    "@/common/apollo/refresh-named-queries": refreshNamedQueries,
    "./purchase-rules": purchaseRules,
  };
  vm.runInNewContext(
    transpile(path.join(__dirname, "..", "store-purchases.ts")),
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
  return exports as {
    useStorePurchases: (key: string | null) => void;
    waitingPurchaseVar: (...next: boolean[]) => boolean;
    buyStorePlan: (options: {
      platform: "ios" | "android";
      plan: StorePlan;
      offerToken: string | null;
      current: purchaseRules.CurrentStorePlan | null;
    }) => Promise<purchaseRules.PurchaseNotice | null>;
    restoreStorePurchases: (
      platform: "ios" | "android",
    ) => Promise<purchaseRules.PurchaseNotice | null>;
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  events = [];
  refetches = [];
  pendingIOS = [];
  available = [];
  grantsPlan = true;
  confirmFailure = null;
  requested = null;
  holds = {};
  flow = null;
  stop = undefined;
});

describe("the signed-in store session", () => {
  it("opens no store connection without a signed-in account", async () => {
    loadSession("ios").useStorePurchases(null);
    await settle();
    expect(flow).toBe(null);
    expect(events).toEqual([]);
  });

  it("confirms a transaction an earlier iOS launch left unfinished, then finishes it", async () => {
    pendingIOS = [applePurchase("t1")];
    loadSession("ios").useStorePurchases("account-1");
    await settle();
    expect(events).toEqual([
      "connect",
      "confirmStorePurchase jws-t1 no-cache",
      "finish t1",
    ]);
    expect(refetches.length).toBe(1);
  });

  it("confirms a Play purchase nobody acknowledged at launch, and not an acknowledged one", async () => {
    available = [playPurchase("p1"), playPurchase("p2", true)];
    loadSession("android").useStorePurchases("account-1");
    await settle();
    expect(events).toEqual([
      "connect",
      "confirmStorePurchase token-p1 no-cache",
      "finish p1",
    ]);
  });

  it("finishes nothing the backend has not granted, and keeps the plan sheet waiting", async () => {
    grantsPlan = false;
    const session = loadSession("ios");
    session.useStorePurchases("account-1");
    await settle();
    expect((await flow!.processPurchase(applePurchase("t2"))).status).toBe(
      "verified",
    );
    expect(events).toEqual(["connect", "confirmStorePurchase jws-t2 no-cache"]);
    expect(refetches).toEqual([]);

    const pending = { ...applePurchase("t3"), purchaseState: "pending" };
    expect((await flow!.processPurchase(pending)).status).toBe("store_pending");
    expect(session.waitingPurchaseVar()).toBe(true);
  });

  it("refreshes the plan once a purchase is granted, and stops waiting", async () => {
    const session = loadSession("ios");
    session.useStorePurchases("account-1");
    await settle();
    session.waitingPurchaseVar(true);
    expect((await flow!.processPurchase(applePurchase("t4"))).status).toBe(
      "entitled",
    );
    expect(session.waitingPurchaseVar()).toBe(false);
    // w7/011: the plan's documents alone, not every mounted tab's ledger queries.
    expect(refetches).toEqual([
      [
        "PlanScreen",
        "PlanSheet",
        "SubscriptionStatus",
        "PlanStoreBillingChange",
        "PlanStoreBilling",
        "PlanStoreStatus",
      ],
    ]);
  });

  it("closes the store connection at sign-out, so the next account confirms its own purchases", async () => {
    const session = loadSession("ios");
    session.useStorePurchases("account-1");
    await settle();
    session.waitingPurchaseVar(true);
    stop?.();
    await settle();
    expect(events).toEqual(["connect", "disconnect"]);
    expect(session.waitingPurchaseVar()).toBe(false);
  });
});

const storePlan = (tier: string, interval: string): StorePlan => {
  const found = STORE_PLANS.find(
    (candidate) => candidate.tier === tier && candidate.interval === interval,
  );
  if (!found) throw new Error(`no ${tier} ${interval}`);
  return found;
};

/**
 * w7/m9/t013: Apple schedules a move down its order for the next renewal
 * (D6), and StoreKit answers the request with the transaction of the plan
 * that runs until then. On the owner's iPhone that transaction had been
 * confirmed in the same session, so the flow answered from it: the app said
 * "Your plan is active." and the backend heard nothing until Apple's
 * notification.
 */
describe("an App Store change scheduled for the next renewal", () => {
  const GROWTH_YEARLY = "io.beancount.growth.yearly";
  const current: purchaseRules.CurrentStorePlan = {
    productId: GROWTH_YEARLY,
    tier: "GROWTH",
    interval: "year",
  };

  /** A session that already bought and confirmed Growth yearly as `t5`. */
  async function onGrowthYearly() {
    const session = loadSession("ios");
    session.useStorePurchases("account-1");
    await settle();
    expect(
      (await flow!.processPurchase(applePurchase("t5", GROWTH_YEARLY))).status,
    ).toBe("entitled");
    events = [];
    refetches = [];
    requested = applePurchase("t5", GROWTH_YEARLY);
    return session;
  }

  const downgrade = (session: Awaited<ReturnType<typeof onGrowthYearly>>) =>
    session.buyStorePlan({
      platform: "ios",
      plan: storePlan("GROWTH", "month"),
      offerToken: null,
      current,
    });

  it("confirms the running plan's transaction again, refreshes the plan and says the change starts at the renewal", async () => {
    const session = await onGrowthYearly();

    expect(await downgrade(session)).toEqual({
      key: "planChangeAtRenewal",
      type: "text",
    });
    // The backend reads Apple's renewal information, and the transaction,
    // finished at its purchase, is not finished again.
    expect(events).toEqual([
      "connect",
      "storePurchaseIdentity",
      "request io.beancount.growth.monthly",
      "confirmStorePurchase jws-t5 no-cache",
    ]);
    expect(refetches).toEqual([[...refreshNamedQueries.PLAN_QUERIES]]);
  });

  it("still says so when the backend cannot be reached, as Apple has scheduled it", async () => {
    const session = await onGrowthYearly();
    confirmFailure = new Error("Network request failed");

    expect((await downgrade(session))?.key).toBe("planChangeAtRenewal");
  });

  it("names the account that owns the running plan instead", async () => {
    const session = await onGrowthYearly();
    confirmFailure = {
      graphQLErrors: [
        {
          message: "owned elsewhere",
          extensions: {
            code: "CONFLICT",
            reason: "PURCHASE_OWNED_ELSEWHERE",
            ownerEmail: "o***@example.com",
          },
        },
      ],
    };

    expect(await downgrade(session)).toEqual({
      key: "planPurchaseOwnedElsewhere",
      type: "error",
      params: { email: "o***@example.com" },
    });
  });

  it("says a purchase of the plan asked for is active, through the flow", async () => {
    const session = await onGrowthYearly();
    requested = applePurchase("t6", "io.beancount.organization.monthly");

    expect(
      await session.buyStorePlan({
        platform: "ios",
        plan: storePlan("ORGANIZATION", "month"),
        offerToken: null,
        current,
      }),
    ).toEqual({ key: "planPurchaseDone", type: "success" });
    expect(events.slice(-2)).toEqual([
      "confirmStorePurchase jws-t6 no-cache",
      "finish t6",
    ]);
  });
});

describe("a purchase whose session ends before the store answers", () => {
  /** Makes the named call wait, and returns its release. */
  function hold(name: "connect" | "identity" | "request" | "sync") {
    let release = () => {};
    holds[name] = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  async function signedIn() {
    const session = loadSession("ios");
    session.useStorePurchases("account-1");
    await settle();
    events = [];
    return session;
  }

  /** Signs out and in as the next account, whose own start-up is not at issue. */
  async function switchAccount(session: ReturnType<typeof loadSession>) {
    stop?.();
    const held = holds;
    holds = {};
    session.useStorePurchases("account-2");
    await settle();
    holds = held;
    events = [];
  }

  const buy = (session: ReturnType<typeof loadSession>) =>
    session.buyStorePlan({
      platform: "ios",
      plan: storePlan("PREMIUM", "month"),
      offerToken: null,
      current: null,
    });

  it("sends and finishes nothing after a sign-out, and the next session's recovery confirms it", async () => {
    const session = await signedIn();
    requested = applePurchase("t7");
    const release = hold("request");
    const bought = buy(session);
    await settle();
    stop?.();
    events = [];
    release();
    expect(await bought).toBe(null);
    expect(events).toEqual([]);

    pendingIOS = [applePurchase("t7")];
    session.useStorePurchases("account-2");
    await settle();
    expect(events).toEqual([
      "connect",
      "confirmStorePurchase jws-t7 no-cache",
      "finish t7",
    ]);
  });

  it("sends and finishes nothing once the next account is signed in", async () => {
    const session = await signedIn();
    requested = applePurchase("t8");
    const release = hold("request");
    const bought = buy(session);
    await settle();
    await switchAccount(session);
    release();
    expect(await bought).toBe(null);
    expect(events).toEqual([]);
  });

  it("does not confirm a change at renewal for the next account", async () => {
    const session = await signedIn();
    requested = applePurchase("t9", "io.beancount.growth.yearly");
    const release = hold("request");
    const bought = buy(session);
    await settle();
    await switchAccount(session);
    release();
    expect(await bought).toBe(null);
    expect(events).toEqual([]);
  });

  it("asks for no billing identity when the connection opens after the switch", async () => {
    const session = await signedIn();
    const release = hold("connect");
    const bought = buy(session);
    await settle();
    await switchAccount(session);
    release();
    expect(await bought).toBe(null);
    expect(events).toEqual([]);
  });

  it("opens no payment sheet when the identity arrives after the switch", async () => {
    const session = await signedIn();
    const release = hold("identity");
    const bought = buy(session);
    await settle();
    await switchAccount(session);
    release();
    expect(await bought).toBe(null);
    expect(events).toEqual([]);
  });

  it("restores nothing for the next account, and restores for a live session", async () => {
    const session = await signedIn();
    available = [applePurchase("t10")];
    const release = hold("sync");
    const abandoned = session.restoreStorePurchases("ios");
    await settle();
    await switchAccount(session);
    release();
    expect(await abandoned).toBe(null);
    expect(events).toEqual([]);

    expect((await session.restoreStorePurchases("ios"))?.key).toBe(
      "planPurchaseDone",
    );
    expect(events).toEqual([
      "connect",
      "sync",
      "confirmStorePurchase jws-t10 no-cache",
      "finish t10",
    ]);
  });
});
