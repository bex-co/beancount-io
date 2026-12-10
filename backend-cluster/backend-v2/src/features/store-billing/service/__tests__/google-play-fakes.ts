import {
  GooglePlayError,
  type GooglePlaySubscription,
  type IGooglePlayPublisher,
} from "../../client/google-play-api";
import {
  GooglePushRefused,
  type IGooglePushVerifier,
} from "../../client/google-play-push-verifier";
import type { GooglePlayAccess } from "../store-billing-service";

/** The Authorization header the fake push verifier accepts. */
export const GENUINE_PUSH = "Bearer genuine-google-oidc-token";

/**
 * Google Play as the service sees it: a token Google does not know is
 * refused, as the real API refuses it with 404, and an acknowledgement
 * changes what the next read reports. `failures` makes a call fail, after
 * it is recorded in `calls`.
 */
export function fakeGooglePlay(
  purchases: Record<string, GooglePlaySubscription> = {},
) {
  const calls: string[] = [];
  const failures: {
    read?: GooglePlayError;
    acknowledge?: GooglePlayError;
    cancel?: GooglePlayError;
  } = {};
  let onAcknowledge: (token: string) => void = () => {};

  const publisher: IGooglePlayPublisher = {
    async subscription(token) {
      calls.push("read");
      if (failures.read) throw failures.read;
      const purchase = purchases[token];
      if (!purchase) throw new GooglePlayError(true, 404);
      return structuredClone(purchase);
    },
    async acknowledge(productId, token) {
      calls.push(`acknowledge ${productId}`);
      onAcknowledge(token);
      if (failures.acknowledge) throw failures.acknowledge;
      purchases[token].acknowledgementState =
        "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
    },
    async cancelRenewal(token) {
      calls.push(`cancel ${token}`);
      if (failures.cancel) throw failures.cancel;
    },
  };
  const pushes: IGooglePushVerifier = {
    async verify(authorization) {
      if (authorization !== GENUINE_PUSH) throw new GooglePushRefused(false);
    },
  };
  const access: GooglePlayAccess = { publisher, pushes };
  return {
    access,
    purchases,
    calls,
    failures,
    /** Run `check` when the service acknowledges a purchase. */
    whenAcknowledging(check: (token: string) => void) {
      onAcknowledge = check;
    },
  };
}

/** A Pub/Sub push body carrying `notification`, as Pub/Sub sends it. */
export function aPush(notification: object, messageId = "1000000000000001") {
  return {
    message: {
      data: Buffer.from(JSON.stringify(notification)).toString("base64"),
      messageId,
      message_id: messageId,
      publishTime: "2026-12-10T18:00:01.000Z",
    },
    subscription: "projects/example/subscriptions/play-rtdn-push",
  };
}

/** A Google Play subscription notification for `purchaseToken`. */
export function aSubscriptionNotification(
  notificationType: number,
  purchaseToken: string,
  eventTimeMillis: number,
  packageName = "io.beancount.android",
) {
  return {
    version: "1.0",
    packageName,
    eventTimeMillis: String(eventTimeMillis),
    subscriptionNotification: {
      version: "1.0",
      notificationType,
      purchaseToken,
    },
  };
}

/** Google Play's voided purchase notification for a subscription order. */
export function aVoidedNotification(
  purchaseToken: string,
  eventTimeMillis: number,
  productType = 1,
) {
  return {
    version: "1.0",
    packageName: "io.beancount.android",
    eventTimeMillis: String(eventTimeMillis),
    voidedPurchaseNotification: {
      purchaseToken,
      orderId: "GPA.0000-0000-0000-00001",
      productType,
      refundType: 1,
    },
  };
}
