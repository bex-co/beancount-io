import Router from "@koa/router";
import { NotFoundError } from "@/shared/errors";
import { StoreProvider } from "@/features/store-billing/data/store-subscription-model";
import type {
  IAdminService,
  StoreBillingReconciliation,
} from "../../service/admin-service";
import { registerReconcileStoreBillingRoute } from "../reconcile-store-billing-handler";

/** The route's middleware: bodyParser, the admin token, the body check, the handler. */
function route(adminService: Pick<IAdminService, "reconcileStoreBilling">) {
  const router = new Router();
  router.post = jest.fn();
  registerReconcileStoreBillingRoute(
    router,
    adminService as unknown as IAdminService,
  );
  const [path, , tokenCheck, bodyCheck, handler] = (router.post as jest.Mock)
    .mock.calls[0] as [string, ...Router.Middleware[]];
  return { path, tokenCheck, bodyCheck, handler };
}

const context = (body: unknown) =>
  ({
    headers: {},
    request: { body },
    body: null,
    status: 200,
  }) as unknown as Router.RouterContext;

describe("POST /api/admin/reconcile-store-billing", () => {
  const result: StoreBillingReconciliation = {
    reconciliation: {
      confirmed: 1,
      corrected: 0,
      gone: 0,
      skipped: 0,
      failed: 0,
    },
    billing: { source: StoreProvider.GOOGLE_PLAY, duplicateBilling: false },
    storeSubscriptions: [],
  };

  it("sits behind the admin token and answers with what the re-read found", async () => {
    const reconcileStoreBilling = jest.fn(async () => result);
    const { path, tokenCheck, handler } = route({ reconcileStoreBilling });
    const ctx = context({ email: "alice@example.com" });

    await handler(ctx, async () => {});

    expect(path).toBe("/api/admin/reconcile-store-billing");
    expect(tokenCheck.name).toBe("apiTokenRequired");
    expect(reconcileStoreBilling).toHaveBeenCalledWith("alice@example.com");
    expect(ctx.body).toEqual({ ok: true, ...result });
  });

  it("refuses a body that states a plan before reaching the service", async () => {
    const reconcileStoreBilling = jest.fn(async () => result);
    const { bodyCheck } = route({ reconcileStoreBilling });
    const ctx = context({ email: "alice@example.com", tier: "ORGANIZATION" });
    const next = jest.fn(async () => {});

    await bodyCheck(ctx, next);

    expect(ctx.status).toBe(400);
    expect(next).not.toHaveBeenCalled();
    expect(reconcileStoreBilling).not.toHaveBeenCalled();
  });

  it("propagates an unknown account", async () => {
    const { handler } = route({
      reconcileStoreBilling: jest.fn(async () => {
        throw new NotFoundError("User", "nobody@example.com");
      }),
    });

    await expect(
      handler(context({ email: "nobody@example.com" }), async () => {}),
    ).rejects.toThrow(NotFoundError);
  });
});
