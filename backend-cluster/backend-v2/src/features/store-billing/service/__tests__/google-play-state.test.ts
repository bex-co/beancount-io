import { SubscriptionTier } from "@/features/stripe/service/stripe";
import {
  aPlaySubscription,
  minutesAfterPurchase,
  PLAY_TOKEN,
} from "../../client/__tests__/google-play-fixtures";
import { googlePlayState } from "../google-play-state";
import { playNotificationSubject } from "../google-play-notification";

const NOW = minutesAfterPurchase(2);
const A_YEAR_ON = "2027-12-10T18:05:00.000Z";

/** The fixture purchase carrying several line items, in this order. */
function withLineItems(
  ...items: Array<{ productId: string; basePlanId: string; expiryTime: string }>
) {
  const subscription = aPlaySubscription();
  const [template] = subscription.lineItems ?? [];
  subscription.lineItems = items.map(({ basePlanId, ...item }) => ({
    ...template,
    ...item,
    offerDetails: { basePlanId },
  }));
  return subscription;
}

const stateOf = (subscription: ReturnType<typeof aPlaySubscription>) =>
  googlePlayState(
    { purchaseToken: PLAY_TOKEN, subscription, revokedAt: null },
    NOW,
  );

describe("googlePlayState's line item (ADR 001 D1, D7)", () => {
  const premium = {
    productId: "premium",
    basePlanId: "monthly",
    expiryTime: "2026-12-10T18:05:00.000Z",
  };
  const growth = {
    productId: "growth",
    basePlanId: "yearly",
    expiryTime: A_YEAR_ON,
  };

  it.each([
    ["listed first", [growth, premium]],
    ["listed last", [premium, growth]],
  ])("sells the plan of the item lasting longest, %s", (_case, items) => {
    expect(stateOf(withLineItems(...items))).toMatchObject({
      productId: "growth",
      basePlanId: "yearly",
      tier: SubscriptionTier.GROWTH,
      accessEndsAt: new Date(A_YEAR_ON),
    });
  });

  it("passes over an item outside the catalog, however long it lasts", () => {
    const state = stateOf(
      withLineItems(
        { productId: "lifetime", basePlanId: "once", expiryTime: A_YEAR_ON },
        premium,
      ),
    );

    expect(state).toMatchObject({
      productId: "premium",
      tier: SubscriptionTier.PREMIUM,
    });
  });
});

describe("playNotificationSubject's revocation time (ADR 001 D11)", () => {
  it.each([
    ["missing", undefined],
    ["not a number", "soon"],
    ["zero", "0"],
  ])("falls back to when it is processed for a time %s", (_case, time) => {
    const subject = playNotificationSubject(
      {
        packageName: "io.beancount.android",
        eventTimeMillis: time,
        subscriptionNotification: {
          notificationType: 12,
          purchaseToken: PLAY_TOKEN,
        },
      },
      NOW,
    );

    expect(subject).toMatchObject({
      kind: "SUBSCRIPTION_REVOKED",
      revocationReportedAt: NOW,
    });
  });
});
