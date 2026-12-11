import Router from "@koa/router";
import { AdminService } from "../../service/admin-service";
import { registerLedgerLimitsRoute } from "../ledger-limits-handler";
import {
  getTierLimits,
  SubscriptionTier,
} from "@/features/stripe/service/stripe";

jest.mock("@/features/stripe/operations/get-user-tier", () => ({
  getUserTierLimits: jest.fn(),
}));
import { getUserTierLimits } from "@/features/stripe/operations/get-user-tier";
const tierLimits = getUserTierLimits as jest.Mock;

/**
 * The ledger service asks this route once per write and checks both the
 * directive and the size limit against the answer (w7/m10), so the answer
 * carries both from one tier resolution.
 */
function handlerFor(service: AdminService): Router.Middleware {
  const router = new Router();
  const get = jest.fn();
  router.get = get;
  registerLedgerLimitsRoute(router, service);
  const call = get.mock.calls.find(
    (args) => args[0] === "/api/admin/ledger-limits/:ledgerUsername",
  );
  // [path, apiTokenRequired, handler]
  return call[2] as Router.Middleware;
}

function realService(): AdminService {
  const models = {
    user: { getUserByUsername: jest.fn(async () => ({ id: "u_1" })) },
    paidCustomer: {},
  };
  return new AdminService(
    models as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe("GET /api/admin/ledger-limits/:ledgerUsername", () => {
  beforeEach(() => tierLimits.mockReset());

  const expected: Record<
    SubscriptionTier,
    { maxDirectives: number; maxRepoSizeKb: number }
  > = {
    [SubscriptionTier.FREE]: { maxDirectives: 1000, maxRepoSizeKb: 102_400 },
    [SubscriptionTier.PREMIUM]: { maxDirectives: -1, maxRepoSizeKb: 1_048_576 },
    [SubscriptionTier.GROWTH]: { maxDirectives: -1, maxRepoSizeKb: 5_242_880 },
    [SubscriptionTier.ORGANIZATION]: {
      maxDirectives: -1,
      maxRepoSizeKb: 20_971_520,
    },
    [SubscriptionTier.ENTERPRISE]: { maxDirectives: -1, maxRepoSizeKb: -1 },
  };

  for (const tier of Object.values(SubscriptionTier)) {
    it(`returns both limits for ${tier} from one tier resolution`, async () => {
      tierLimits.mockResolvedValue(getTierLimits(tier));
      const ctx = { params: { ledgerUsername: "alice" }, body: undefined };

      await handlerFor(realService())(ctx as never, jest.fn());

      expect(ctx.body).toEqual({ ok: true, ...expected[tier] });
      expect(tierLimits).toHaveBeenCalledTimes(1);
    });
  }
});
