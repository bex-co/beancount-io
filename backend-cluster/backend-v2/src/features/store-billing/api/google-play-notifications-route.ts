import type Router from "@koa/router";
import type { ServiceLayer } from "@/foundation/composition";

/**
 * Where the `play-rtdn-push` Pub/Sub subscription pushes Google Play's
 * real-time developer notifications (ADR 001 D7). The push subscription sets
 * this URL as its OIDC token's audience.
 */
export const GOOGLE_PLAY_NOTIFICATIONS_PATH =
  "/api-gateway/store-billing/google-play/notifications";

/**
 * Google Play real-time developer notifications, pushed by Pub/Sub. Google's
 * OIDC token is the credential: the service verifies it before it reads or
 * writes anything, and refuses a missing or forged one with 401. Any answer
 * but a success makes Pub/Sub push the message again.
 */
export function setGooglePlayNotificationsRoute(
  router: Router,
  layers: { services: Pick<ServiceLayer, "storeBilling"> },
): void {
  router.post(GOOGLE_PLAY_NOTIFICATIONS_PATH, async (ctx) => {
    await layers.services.storeBilling.handleGooglePlayNotification({
      authorization: ctx.get("authorization") || undefined,
      body: ctx.request.body,
    });
    ctx.status = 200;
    ctx.body = { received: true };
  });
}
