import {
  changeAtRenewalNotice,
  confirmationOf,
  confirmInput,
  heldPlayPurchase,
  purchaseNotice,
  purchaseRequest,
  refusalOf,
  replacementMode,
  requestedPurchase,
  requestFailureNotice,
  restoreFailureNotice,
  restoreNotice,
  type CurrentStorePlan,
} from "../purchase-rules";
import { STORE_PLANS, type StorePlan } from "../store-catalog";
import { StoreProvider } from "../../../generated-graphql/types";

const plan = (tier: string, interval: string): StorePlan => {
  const found = STORE_PLANS.find(
    (candidate) => candidate.tier === tier && candidate.interval === interval,
  );
  if (!found) throw new Error(`no ${tier} ${interval}`);
  return found;
};

const on = (tier: string, interval: "month" | "year"): CurrentStorePlan => ({
  productId: tier.toLowerCase(),
  tier,
  interval,
});

const graphQLError = (extensions: Record<string, unknown>) => ({
  graphQLErrors: [{ message: "refused", extensions }],
});

describe("confirmInput", () => {
  it("sends the App Store's signed transaction as signedTransaction", () => {
    expect(
      confirmInput({
        store: "apple",
        productId: "io.beancount.premium.monthly",
        purchaseToken: "header.payload.signature",
      }),
    ).toEqual({
      provider: StoreProvider.AppStore,
      signedTransaction: "header.payload.signature",
    });
  });

  it("sends Google Play's purchase token as purchaseToken", () => {
    expect(
      confirmInput({
        store: "google",
        productId: "premium",
        purchaseToken: "play-token",
      }),
    ).toEqual({
      provider: StoreProvider.GooglePlay,
      purchaseToken: "play-token",
    });
  });

  it("refuses a purchase without evidence, or from another store", () => {
    expect(() =>
      confirmInput({ store: "apple", productId: "p", purchaseToken: null }),
    ).toThrow();
    expect(() =>
      confirmInput({ store: "amazon", productId: "p", purchaseToken: "t" }),
    ).toThrow();
  });
});

describe("confirmationOf", () => {
  it("grants only a purchase that gives the account its plan now", () => {
    expect(confirmationOf({ grantsPlan: true, status: "ACTIVE" })).toEqual({
      status: "entitled",
      alreadyGranted: false,
    });
    expect(confirmationOf({ grantsPlan: true, status: "GRACE" })).toEqual({
      status: "entitled",
      alreadyGranted: false,
    });
  });

  it("settles a purchase that ended for good", () => {
    expect(confirmationOf({ grantsPlan: false, status: "EXPIRED" })).toEqual({
      status: "invalid",
      reason: "EXPIRED",
    });
    expect(confirmationOf({ grantsPlan: false, status: "REVOKED" })).toEqual({
      status: "invalid",
      reason: "REVOKED",
    });
  });

  it("keeps a valid purchase that grants nothing yet open", () => {
    for (const status of ["PENDING", "ON_HOLD", "UNKNOWN"]) {
      expect(confirmationOf({ grantsPlan: false, status })).toEqual({
        status: "verified",
      });
    }
  });
});

describe("refusalOf", () => {
  it("reads another account's purchase, with its masked email", () => {
    expect(
      refusalOf(
        graphQLError({
          code: "CONFLICT",
          reason: "PURCHASE_OWNED_ELSEWHERE",
          ownerEmail: "a***@e***.com",
        }),
      ),
    ).toEqual({
      confirmation: { status: "ownership_conflict", alreadyGranted: true },
      ownerEmail: "a***@e***.com",
    });
    expect(
      refusalOf(
        graphQLError({
          code: "CONFLICT",
          reason: "PURCHASE_OWNED_ELSEWHERE",
          ownerEmail: null,
        }),
      )?.ownerEmail,
    ).toBe(null);
  });

  it("settles evidence that is not a Beancount plan", () => {
    expect(refusalOf(graphQLError({ code: "BAD_USER_INPUT" }))).toEqual({
      confirmation: { status: "invalid" },
      ownerEmail: null,
    });
  });

  it("says nothing about a purchase on a failure that settles nothing", () => {
    // Offline, a server error, another conflict, and a server older than the
    // mutation: the purchase stays unfinished for a later launch.
    expect(refusalOf(new Error("Network request failed"))).toBe(null);
    expect(refusalOf(graphQLError({ code: "INTERNAL_SERVER_ERROR" }))).toBe(
      null,
    );
    expect(refusalOf(graphQLError({ code: "CONFLICT" }))).toBe(null);
    expect(
      refusalOf({
        graphQLErrors: [
          {
            message:
              'Cannot query field "confirmStorePurchase" on type "Mutation".',
            extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
          },
        ],
      }),
    ).toBe(null);
  });
});

describe("replacementMode", () => {
  it("changes the cycle within one tier without proration, in both directions", () => {
    // Play refuses any other mode but charge-full-price between the base
    // plans of one subscription.
    for (const tier of ["PREMIUM", "GROWTH"]) {
      expect(replacementMode(on(tier, "month"), plan(tier, "year"))).toBe(
        "without-proration",
      );
      expect(replacementMode(on(tier, "year"), plan(tier, "month"))).toBe(
        "without-proration",
      );
    }
  });

  it("charges a same-period gain between tiers prorated, at once", () => {
    expect(
      replacementMode(on("PREMIUM", "month"), plan("GROWTH", "month")),
    ).toBe("charge-prorated-price");
    expect(
      replacementMode(on("GROWTH", "month"), plan("ORGANIZATION", "month")),
    ).toBe("charge-prorated-price");
    expect(replacementMode(on("PREMIUM", "year"), plan("GROWTH", "year"))).toBe(
      "charge-prorated-price",
    );
  });

  it("prorates in time a gain between tiers that changes the period", () => {
    // A higher tier's plan is a gain over a lower tier's in either cycle.
    expect(
      replacementMode(on("PREMIUM", "month"), plan("GROWTH", "year")),
    ).toBe("with-time-proration");
    expect(
      replacementMode(on("PREMIUM", "year"), plan("GROWTH", "month")),
    ).toBe("with-time-proration");
    expect(
      replacementMode(on("GROWTH", "year"), plan("ORGANIZATION", "month")),
    ).toBe("with-time-proration");
  });

  it("defers a loss between tiers to the end of the paid period", () => {
    expect(
      replacementMode(on("GROWTH", "month"), plan("PREMIUM", "month")),
    ).toBe("deferred");
    expect(
      replacementMode(on("GROWTH", "month"), plan("PREMIUM", "year")),
    ).toBe("deferred");
    expect(
      replacementMode(on("ORGANIZATION", "month"), plan("GROWTH", "year")),
    ).toBe("deferred");
  });
});

describe("purchaseRequest", () => {
  const identity = {
    appleAppAccountToken: "0f8fad5b-d9cb-469f-a165-70867728950e",
    googleObfuscatedAccountId: "obfuscated-account",
  };

  it("buys the App Store product with the account's token", () => {
    expect(
      purchaseRequest({
        platform: "ios",
        plan: plan("GROWTH", "year"),
        identity,
        offerToken: null,
        replacing: null,
      }),
    ).toEqual({
      type: "subs",
      request: {
        apple: {
          sku: "io.beancount.growth.yearly",
          appAccountToken: identity.appleAppAccountToken,
        },
      },
    });
  });

  it("buys the Play base plan's offer with the obfuscated account ID", () => {
    expect(
      purchaseRequest({
        platform: "android",
        plan: plan("PREMIUM", "year"),
        identity,
        offerToken: "yearly-offer",
        replacing: null,
      }),
    ).toEqual({
      type: "subs",
      request: {
        google: {
          skus: ["premium"],
          subscriptionOffers: [{ sku: "premium", offerToken: "yearly-offer" }],
          obfuscatedAccountId: "obfuscated-account",
        },
      },
    });
  });

  it("names the Play subscription a change replaces, and how", () => {
    const request = purchaseRequest({
      platform: "android",
      plan: plan("GROWTH", "month"),
      identity,
      offerToken: "growth-monthly-offer",
      replacing: {
        purchaseToken: "old-token",
        productId: "premium",
        mode: "charge-prorated-price",
      },
    });
    expect(request.request.google).toEqual({
      skus: ["growth"],
      subscriptionOffers: [
        { sku: "growth", offerToken: "growth-monthly-offer" },
      ],
      obfuscatedAccountId: "obfuscated-account",
      purchaseToken: "old-token",
      subscriptionProductReplacementParams: {
        oldProductId: "premium",
        replacementMode: "charge-prorated-price",
      },
    });
  });

  it("refuses a Play purchase without the store's offer", () => {
    expect(() =>
      purchaseRequest({
        platform: "android",
        plan: plan("PREMIUM", "month"),
        identity,
        offerToken: null,
        replacing: null,
      }),
    ).toThrow();
  });
});

describe("heldPlayPurchase", () => {
  const purchase = (
    store: string,
    productId: string,
    purchaseState = "purchased",
    purchaseToken: string | null = `${store}-${productId}`,
  ) => ({ store, productId, purchaseState, purchaseToken });

  it("finds the subscription this device's Play account holds", () => {
    const held = purchase("google", "premium");
    expect(
      heldPlayPurchase(
        [purchase("google", "growth"), purchase("apple", "premium"), held],
        "premium",
      ),
    ).toBe(held);
  });

  it("finds nothing when another Google account bought the plan", () => {
    expect(heldPlayPurchase([purchase("google", "growth")], "premium")).toBe(
      undefined,
    );
    expect(
      heldPlayPurchase([purchase("google", "premium", "pending")], "premium"),
    ).toBe(undefined);
    expect(
      heldPlayPurchase(
        [purchase("google", "premium", "purchased", null)],
        "premium",
      ),
    ).toBe(undefined);
  });
});

describe("requestedPurchase", () => {
  it("picks the purchase of the requested product", () => {
    const other = { productId: "growth" };
    const asked = { productId: "premium" };
    expect(requestedPurchase([other, asked], "premium")).toBe(asked);
    expect(requestedPurchase(asked, "premium")).toBe(asked);
  });

  it("falls back to the one purchase a deferred change reports", () => {
    const changed = { productId: "growth" };
    expect(requestedPurchase([changed], "premium")).toBe(changed);
  });

  it("returns the running plan's transaction StoreKit answers a downgrade with", () => {
    const running = { productId: "io.beancount.growth.yearly" };
    expect(requestedPurchase(running, "io.beancount.growth.monthly")).toBe(
      running,
    );
  });

  it("finds nothing in an empty answer", () => {
    expect(requestedPurchase(null, "premium")).toBe(undefined);
    expect(requestedPurchase([], "premium")).toBe(undefined);
  });
});

describe("purchaseNotice", () => {
  it("says the plan is active, or that a change waits for the store", () => {
    expect(
      purchaseNotice({ status: "entitled", alreadyGranted: false }),
    ).toEqual({ key: "planPurchaseDone", type: "success" });
    expect(
      purchaseNotice({
        status: "entitled",
        alreadyGranted: false,
        changePending: true,
      }),
    ).toEqual({ key: "planChangeScheduled", type: "text" });
  });

  it("shows a purchase the store has not completed as waiting", () => {
    for (const status of [
      { status: "store_pending" as const },
      { status: "verified" as const },
    ]) {
      expect(purchaseNotice(status).waiting).toBe(true);
      expect(purchaseNotice(status).key).toBe("planPurchaseWaiting");
    }
  });

  it("names the account that owns the purchase", () => {
    expect(
      purchaseNotice(
        { status: "ownership_conflict", alreadyGranted: true },
        "a***@e***.com",
      ),
    ).toEqual({
      key: "planPurchaseOwnedElsewhere",
      type: "error",
      params: { email: "a***@e***.com" },
    });
    expect(
      purchaseNotice({ status: "ownership_conflict", alreadyGranted: true })
        .key,
    ).toBe("planPurchaseOwnedElsewhereUnnamed");
  });

  it("says an unconfirmed purchase is tried again, and an invalid one is not", () => {
    expect(
      purchaseNotice({ status: "failed", error: new Error("offline") }).key,
    ).toBe("planPurchaseNotConfirmed");
    expect(purchaseNotice({ status: "invalid" }).key).toBe(
      "planPurchaseInvalid",
    );
  });
});

// w7/m9/t013: Apple applies a move down its order at the next renewal (D6).
describe("changeAtRenewalNotice", () => {
  it("says the change starts at the renewal, not that the plan is active", () => {
    for (const confirmation of [
      { status: "entitled" as const, alreadyGranted: false },
      null,
    ]) {
      expect(changeAtRenewalNotice(confirmation)).toEqual({
        key: "planChangeAtRenewal",
        type: "text",
      });
    }
  });

  it("gives the backend's refusal of the running plan as any purchase's", () => {
    expect(
      changeAtRenewalNotice(
        { status: "ownership_conflict", alreadyGranted: true },
        "a***@e***.com",
      ),
    ).toEqual({
      key: "planPurchaseOwnedElsewhere",
      type: "error",
      params: { email: "a***@e***.com" },
    });
    expect(changeAtRenewalNotice({ status: "invalid" }).key).toBe(
      "planPurchaseInvalid",
    );
    expect(changeAtRenewalNotice({ status: "verified" }).key).toBe(
      "planPurchaseWaiting",
    );
  });
});

describe("requestFailureNotice", () => {
  it("says nothing after a cancel", () => {
    expect(requestFailureNotice("user-cancelled")).toBe(null);
  });

  it("shows Ask to Buy as waiting for approval", () => {
    expect(requestFailureNotice("deferred-payment")?.waiting).toBe(true);
  });

  it("reports any other failure", () => {
    expect(requestFailureNotice("item-unavailable")).toEqual({
      key: "planPurchaseFailed",
      type: "error",
    });
    expect(requestFailureNotice(null)?.key).toBe("planPurchaseFailed");
  });
});

describe("restoreNotice", () => {
  const owners = new Map([["t2", "a***@e***.com"]]);
  const outcome = (
    id: string,
    status: Parameters<typeof purchaseNotice>[0],
  ) => ({
    purchase: { id },
    status,
  });
  const conflict = outcome("t2", {
    status: "ownership_conflict",
    alreadyGranted: true,
  });

  it("says the plan is active when any purchase restored it", () => {
    expect(
      restoreNotice(
        [conflict, outcome("t1", { status: "entitled", alreadyGranted: true })],
        owners,
      ),
    ).toEqual({ key: "planPurchaseDone", type: "success" });
  });

  it("names the account that owns the restored purchase", () => {
    expect(restoreNotice([conflict], owners)).toEqual({
      key: "planPurchaseOwnedElsewhere",
      type: "error",
      params: { email: "a***@e***.com" },
    });
    expect(restoreNotice([conflict], new Map()).key).toBe(
      "planPurchaseOwnedElsewhereUnnamed",
    );
  });

  it("shows a purchase the store has not completed as waiting", () => {
    expect(
      restoreNotice([outcome("p1", { status: "store_pending" })], owners)
        .waiting,
    ).toBe(true);
  });

  it("asks to try again when the backend could not take a purchase", () => {
    expect(
      restoreNotice(
        [outcome("t3", { status: "failed", error: new Error("offline") })],
        owners,
      ),
    ).toEqual({ key: "planRestoreFailed", type: "error" });
  });

  it("says there is nothing to restore when no purchase is current", () => {
    expect(restoreNotice([], owners)).toEqual({
      key: "planRestoreNothing",
      type: "text",
    });
    expect(
      restoreNotice(
        [outcome("t4", { status: "invalid", reason: "EXPIRED" })],
        owners,
      ).key,
    ).toBe("planRestoreNothing");
  });

  it("says nothing when the user cancels the store's sign-in", () => {
    expect(restoreFailureNotice("user-cancelled")).toBe(null);
    expect(restoreFailureNotice("network-error")).toEqual({
      key: "planRestoreFailed",
      type: "error",
    });
  });
});
