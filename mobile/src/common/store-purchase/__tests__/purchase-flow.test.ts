import fs from "fs";
import * as ts from "typescript";
import type {
  PurchaseFlow,
  PurchaseFlowOptions,
  PurchaseFlowPurchase,
} from "expo-iap";
import { backendConfirmation, restoreNotice } from "../purchase-rules";

/**
 * The app confirms purchases through `expo-iap`'s own purchase flow
 * (`store-purchases.ts`). Its core is plain ESM without imports, so the unit
 * runner loads it as CommonJS and these tests run the real flow with the
 * app's backend confirmation: no transaction may finish before the backend
 * accepts it (ADR 001 D7).
 */
type CreatePurchaseFlow = <P extends PurchaseFlowPurchase>(
  options: PurchaseFlowOptions<P>,
) => PurchaseFlow<P>;

function loadPurchaseFlow(): CreatePurchaseFlow {
  const file = require.resolve("expo-iap/build/purchase-flow-core.js");
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  const loaded = { exports: {} as { createPurchaseFlow?: CreatePurchaseFlow } };
  new Function("module", "exports", outputText)(loaded, loaded.exports);
  if (!loaded.exports.createPurchaseFlow) {
    throw new Error("expo-iap's purchase flow core moved");
  }
  return loaded.exports.createPurchaseFlow;
}

const createPurchaseFlow = loadPurchaseFlow();

interface TestPurchase extends PurchaseFlowPurchase {
  purchaseToken: string;
}

const applePurchase = (
  id: string,
  purchaseState = "purchased",
): TestPurchase => ({
  id,
  productId: "io.beancount.premium.monthly",
  purchaseState,
  purchaseToken: `jws-${id}`,
  store: "apple",
  quantity: 1,
  transactionDate: 1_765_000_000_000,
});

const playPurchase = (
  id: string,
  isAcknowledgedAndroid = false,
  purchaseState = "purchased",
): TestPurchase => ({
  id,
  productId: "premium",
  purchaseState,
  purchaseToken: `token-${id}`,
  store: "google",
  quantity: 1,
  isAcknowledgedAndroid,
  transactionDate: 1_765_000_000_000,
});

type Answer = { grantsPlan: boolean; status: string } | Error | object;

/** One launch of the app: the flow, the backend it confirms with, the store. */
function launch({
  answer,
  pendingIOS,
  available = [],
}: {
  answer: (input: unknown) => Promise<Answer>;
  /** StoreKit's unfinished transactions; absent on Android, as in the SDK. */
  pendingIOS?: TestPurchase[];
  available?: TestPurchase[];
}) {
  const events: string[] = [];
  const confirmed: unknown[] = [];
  const owners = new Map<string, string | null>();
  const flow = createPurchaseFlow<TestPurchase>({
    isConsumable: () => false,
    confirmWithBackend: backendConfirmation(async (input) => {
      confirmed.push(input);
      events.push("confirm");
      const result = await answer(input);
      events.push("answered");
      if (result instanceof Error || !("grantsPlan" in result)) throw result;
      return result as { grantsPlan: boolean; status: string };
    }, owners),
    finishTransaction: async ({ purchase }) => {
      events.push(`finish ${purchase.id}`);
    },
    getAvailablePurchases: async () => available,
    getPendingTransactionsIOS: pendingIOS && (async () => pendingIOS),
  });
  return { flow, events, confirmed, owners };
}

const granted = async () => ({ grantsPlan: true, status: "ACTIVE" });
const refused = (extensions: Record<string, unknown>) => async () => ({
  graphQLErrors: [{ message: "refused", extensions }],
});

describe("the store purchase flow", () => {
  // The same two rules on each store. An unfinished purchase comes back at
  // the next launch as StoreKit's unfinished transaction, or as a Play
  // purchase nobody acknowledged.
  const stores = [
    {
      store: "an App Store",
      purchase: applePurchase,
      input: { provider: "APP_STORE", signedTransaction: "jws-s1" },
      nextLaunch: (purchase: TestPurchase) => ({ pendingIOS: [purchase] }),
    },
    {
      store: "a Google Play",
      purchase: (id: string) => playPurchase(id),
      input: { provider: "GOOGLE_PLAY", purchaseToken: "token-s1" },
      nextLaunch: (purchase: TestPurchase) => ({ available: [purchase] }),
    },
  ];
  for (const { store, purchase, input, nextLaunch } of stores) {
    it(`finishes ${store} purchase only after the backend grants the plan`, async () => {
      let release: () => void = () => undefined;
      const answered = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { flow, events, confirmed } = launch({
        answer: async () => {
          await answered;
          return { grantsPlan: true, status: "ACTIVE" };
        },
      });

      const outcome = flow.processPurchase(purchase("s1"));
      await Promise.resolve();
      expect(events).toEqual(["confirm"]);
      release();

      expect((await outcome).status).toBe("entitled");
      expect(events).toEqual(["confirm", "answered", "finish s1"]);
      expect(confirmed).toEqual([input]);
    });

    it(`leaves ${store} purchase the backend could not take unfinished, and confirms it at the next launch`, async () => {
      const bought = purchase("s2");
      const first = launch({
        answer: async () => new Error("Network request failed"),
      });
      expect((await first.flow.processPurchase(bought)).status).toBe("failed");
      expect(first.events).toEqual(["confirm", "answered"]);

      const next = launch({ answer: granted, ...nextLaunch(bought) });
      const recovered = await next.flow.recoverPurchases();
      expect(recovered.map(({ status }) => status.status)).toEqual([
        "entitled",
      ]);
      expect(next.events).toEqual(["confirm", "answered", "finish s2"]);
    });
  }

  it("keeps a purchase unfinished on a server without confirmStorePurchase", async () => {
    const { flow, events } = launch({
      // A validation failure, which the server answers with HTTP 400.
      answer: async () => ({
        message: "Response not successful: Received status code 400",
        graphQLErrors: [],
        networkError: {
          statusCode: 400,
          result: {
            errors: [
              {
                message:
                  'Cannot query field "confirmStorePurchase" on type "Mutation".',
                extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
              },
            ],
          },
        },
      }),
    });
    expect((await flow.processPurchase(applePurchase("t3"))).status).toBe(
      "failed",
    );
    expect(events.includes("finish t3")).toBe(false);
  });

  it("neither confirms nor finishes a purchase the store has not completed", async () => {
    const { flow, events } = launch({ answer: granted });
    const status = await flow.processPurchase(
      playPurchase("p1", false, "pending"),
    );
    expect(status.status).toBe("store_pending");
    expect(events).toEqual([]);
  });

  it("does not finish a valid purchase that grants nothing yet", async () => {
    const { flow, events } = launch({
      answer: async () => ({ grantsPlan: false, status: "ON_HOLD" }),
    });
    expect((await flow.processPurchase(playPurchase("p2"))).status).toBe(
      "verified",
    );
    expect(events).toEqual(["confirm", "answered"]);
  });

  it("finishes another account's purchase and names that account", async () => {
    const { flow, events, owners } = launch({
      answer: refused({
        code: "CONFLICT",
        reason: "PURCHASE_OWNED_ELSEWHERE",
        ownerEmail: "a***@e***.com",
      }),
    });
    const status = await flow.processPurchase(applePurchase("t4"));
    expect(status.status).toBe("ownership_conflict");
    expect(events).toEqual(["confirm", "answered", "finish t4"]);
    expect(owners.get("t4")).toBe("a***@e***.com");
  });

  it("finishes an App Store purchase that is not a plan, and leaves a Play one to Google", async () => {
    const apple = launch({ answer: refused({ code: "BAD_USER_INPUT" }) });
    expect((await apple.flow.processPurchase(applePurchase("t5"))).status).toBe(
      "invalid",
    );
    expect(apple.events.includes("finish t5")).toBe(true);

    const play = launch({ answer: refused({ code: "BAD_USER_INPUT" }) });
    expect((await play.flow.processPurchase(playPurchase("p3"))).status).toBe(
      "invalid",
    );
    expect(play.events.includes("finish p3")).toBe(false);
  });

  it("confirms the Play purchases left unacknowledged at launch, and only those", async () => {
    const { flow, events, confirmed } = launch({
      answer: granted,
      available: [playPurchase("p4", false), playPurchase("p5", true)],
    });
    await flow.recoverPurchases();
    expect(confirmed).toEqual([
      { provider: "GOOGLE_PLAY", purchaseToken: "token-p4" },
    ]);
    expect(events).toEqual(["confirm", "answered", "finish p4"]);
  });

  it("restores the store's finished purchases on a new device, and names another account's", async () => {
    const play = launch({
      answer: granted,
      available: [playPurchase("p6", true)],
    });
    const restored = await play.flow.recoverPurchases({
      includeFinished: true,
    });
    expect(play.confirmed).toEqual([
      { provider: "GOOGLE_PLAY", purchaseToken: "token-p6" },
    ]);
    expect(restoreNotice(restored, play.owners).key).toBe("planPurchaseDone");

    const apple = launch({
      answer: refused({
        code: "CONFLICT",
        reason: "PURCHASE_OWNED_ELSEWHERE",
        ownerEmail: "a***@e***.com",
      }),
      pendingIOS: [],
      available: [applePurchase("t6")],
    });
    const owned = await apple.flow.recoverPurchases({ includeFinished: true });
    expect(apple.confirmed).toEqual([
      { provider: "APP_STORE", signedTransaction: "jws-t6" },
    ]);
    expect(restoreNotice(owned, apple.owners)).toEqual({
      key: "planPurchaseOwnedElsewhere",
      type: "error",
      params: { email: "a***@e***.com" },
    });
  });
});
