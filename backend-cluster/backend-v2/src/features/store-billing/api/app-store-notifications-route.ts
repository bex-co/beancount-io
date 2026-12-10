import type Router from "@koa/router";
import type { ServiceLayer } from "@/foundation/composition";

/** Where App Store Connect sends both environments' notifications (ADR 001 D7). */
export const APP_STORE_NOTIFICATIONS_PATH =
  "/api-gateway/store-billing/app-store/notifications";

/**
 * App Store Server Notifications V2. Apple's signature is the credential: the
 * service verifies `signedPayload` before it reads or writes anything, and
 * refuses an unsigned or forged one with 400. Any answer but 200 makes Apple
 * deliver the notification again.
 */
export function setAppStoreNotificationsRoute(
  router: Router,
  layers: { services: Pick<ServiceLayer, "storeBilling"> },
): void {
  router.post(APP_STORE_NOTIFICATIONS_PATH, async (ctx) => {
    const body = ctx.request.body as { signedPayload?: unknown } | undefined;
    const signedPayload = body?.signedPayload;
    await layers.services.storeBilling.handleAppStoreNotification(
      typeof signedPayload === "string" ? signedPayload : undefined,
    );
    ctx.status = 200;
    ctx.body = { received: true };
  });
}
