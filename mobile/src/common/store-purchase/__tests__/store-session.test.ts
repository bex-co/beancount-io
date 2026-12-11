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

const applePurchase = (id: string): TestPurchase => ({
  id,
  productId: "io.beancount.premium.monthly",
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
        return true;
      },
      endConnection: async () => {
        events.push("disconnect");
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
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  events = [];
  refetches = [];
  pendingIOS = [];
  available = [];
  grantsPlan = true;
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
