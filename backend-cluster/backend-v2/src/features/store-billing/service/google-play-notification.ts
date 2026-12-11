import { BadUserInputError } from "@/shared/errors";
import type { GooglePlaySubscription } from "../client/google-play-api";

/**
 * Google Play's real-time developer notification, as Pub/Sub delivers it:
 * base64 JSON in the push's `message.data`. Only what the backend reads is
 * typed; it says that something changed, never what (ADR 001 D7).
 */
export interface DeveloperNotification {
  packageName?: string;
  eventTimeMillis?: string | number;
  subscriptionNotification?: {
    notificationType?: number;
    purchaseToken?: string;
  };
  voidedPurchaseNotification?: {
    purchaseToken?: string;
    orderId?: string;
    productType?: number;
    refundType?: number;
  };
  testNotification?: unknown;
  oneTimeProductNotification?: unknown;
  pendingRefundReviewNotification?: unknown;
}

/** One Pub/Sub push: its message ID, unique per message, and the notification. */
export interface PlayPushMessage {
  messageId: string;
  notification: DeveloperNotification;
}

/** `SubscriptionNotification.notificationType`, by Google's numbering. */
const SUBSCRIPTION_NOTIFICATION_TYPES: Readonly<Record<number, string>> = {
  1: "SUBSCRIPTION_RECOVERED",
  2: "SUBSCRIPTION_RENEWED",
  3: "SUBSCRIPTION_CANCELED",
  4: "SUBSCRIPTION_PURCHASED",
  5: "SUBSCRIPTION_ON_HOLD",
  6: "SUBSCRIPTION_IN_GRACE_PERIOD",
  7: "SUBSCRIPTION_RESTARTED",
  8: "SUBSCRIPTION_PRICE_CHANGE_CONFIRMED",
  9: "SUBSCRIPTION_DEFERRED",
  10: "SUBSCRIPTION_PAUSED",
  11: "SUBSCRIPTION_PAUSE_SCHEDULE_CHANGED",
  12: "SUBSCRIPTION_REVOKED",
  13: "SUBSCRIPTION_EXPIRED",
  17: "SUBSCRIPTION_ITEMS_CHANGED",
  18: "SUBSCRIPTION_CANCELLATION_SCHEDULED",
  19: "SUBSCRIPTION_PRICE_CHANGE_UPDATED",
  20: "SUBSCRIPTION_PENDING_PURCHASE_CANCELED",
  21: "SUBSCRIPTION_PLAN_TRANSITION_UPDATED",
  22: "SUBSCRIPTION_PRICE_STEP_UP_CONSENT_UPDATED",
};
const SUBSCRIPTION_REVOKED = 12;
const VOIDED_SUBSCRIPTION = 1;

/** The push's message, or a refusal of a body that is not one. */
export function playPushMessage(body: unknown): PlayPushMessage {
  const message = (body as { message?: unknown } | null | undefined)
    ?.message as
    | { data?: unknown; messageId?: unknown; message_id?: unknown }
    | null
    | undefined;
  const messageId = message?.messageId ?? message?.message_id;
  if (typeof message?.data !== "string" || typeof messageId !== "string") {
    throw new BadUserInputError(
      "A Google Play notification needs its Pub/Sub message.",
      "message",
    );
  }
  let notification: unknown;
  try {
    notification = JSON.parse(
      Buffer.from(message.data, "base64").toString("utf8"),
    );
  } catch {
    notification = null;
  }
  if (!messageId || typeof notification !== "object" || !notification) {
    throw new BadUserInputError(
      "This Pub/Sub message is not a Google Play developer notification.",
      "message",
    );
  }
  return { messageId, notification: notification as DeveloperNotification };
}

/** The subscription a notification is about, and what Google reported. */
export interface PlayNotificationSubject {
  purchaseToken: string;
  /** The notification type's name, or `VOIDED_PURCHASE`. */
  kind: string;
  /** When Google reports taking the subscription back (D11), else null. */
  revocationReportedAt: Date | null;
}

/** When Google says the event happened, or null when it does not say. */
export function playEventTime(
  notification: DeveloperNotification,
): Date | null {
  const millis = Number(notification.eventTimeMillis);
  return Number.isFinite(millis) && millis > 0 ? new Date(millis) : null;
}

const eventTime = (notification: DeveloperNotification, now: Date) =>
  playEventTime(notification) ?? now;

/**
 * The subscription purchase a notification names, or null for one that
 * names none: Play Console's test, a one-time product, a refund review.
 */
export function playNotificationSubject(
  notification: DeveloperNotification,
  now: Date,
): PlayNotificationSubject | null {
  const {
    subscriptionNotification: changed,
    voidedPurchaseNotification: voided,
  } = notification;
  if (changed?.purchaseToken) {
    const type = changed.notificationType ?? 0;
    return {
      purchaseToken: changed.purchaseToken,
      kind: SUBSCRIPTION_NOTIFICATION_TYPES[type] ?? `TYPE_${type}`,
      revocationReportedAt:
        type === SUBSCRIPTION_REVOKED ? eventTime(notification, now) : null,
    };
  }
  if (voided?.purchaseToken && voided.productType === VOIDED_SUBSCRIPTION) {
    return {
      purchaseToken: voided.purchaseToken,
      kind: "VOIDED_PURCHASE",
      revocationReportedAt: eventTime(notification, now),
    };
  }
  return null;
}

/** What a notification is, for a log line: never a purchase token. */
export function playNotificationKind(
  notification: DeveloperNotification,
): string {
  if (notification.testNotification) return "TEST";
  if (notification.oneTimeProductNotification) return "ONE_TIME_PRODUCT";
  if (notification.pendingRefundReviewNotification) {
    return "PENDING_REFUND_REVIEW";
  }
  if (notification.voidedPurchaseNotification) return "VOIDED_PURCHASE";
  return notification.subscriptionNotification ? "SUBSCRIPTION" : "UNKNOWN";
}

/**
 * What `store_billing_events` keeps of a notification: what happened and
 * Google's re-read, never the purchase token, which claims an unclaimed
 * purchase, nor anything personal.
 */
export function redactedPlayNotification(
  kind: string,
  notification: DeveloperNotification,
  subscription: GooglePlaySubscription,
) {
  const item = subscription.lineItems?.[0];
  const voided = notification.voidedPurchaseNotification;
  return {
    kind,
    eventTimeMillis:
      notification.eventTimeMillis === undefined
        ? null
        : String(notification.eventTimeMillis),
    subscriptionState: subscription.subscriptionState ?? null,
    productId: item?.productId ?? null,
    basePlanId: item?.offerDetails?.basePlanId ?? null,
    latestOrderId: item?.latestSuccessfulOrderId ?? null,
    ...(voided && {
      voidedOrderId: voided.orderId ?? null,
      refundType: voided.refundType ?? null,
    }),
  };
}
