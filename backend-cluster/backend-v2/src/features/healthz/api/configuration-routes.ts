import { tierQuotaRoute } from "@/features/stripe/api/tier-quota-route";
import type Router from "@koa/router";
import { z } from "@/shared/zod-openapi-setup";
import {
  anonymousV1Route,
  registerV1Routes,
  type V1Deps,
} from "@/server/rest/v1-route";
import { json } from "@/server/rest/v1-schemas";
import { readHealth, readFeatureFlags } from "../utils/public-configuration";

// Any `userId` is accepted, and ignored; any other key is refused (w1/218).
export const featureFlagsQuery = z
  .object({ userId: z.string().optional() })
  .strict();

export const CONFIGURATION_V1_ROUTES = [
  tierQuotaRoute,
  anonymousV1Route({
    method: "get",
    path: "/api-gateway/v1/health",
    summary: "Read application health",
    description:
      "The public GraphQL health probe; this is not a dependency readiness check.",
    responses: { 200: json("Application health", z.string()) },
    handler: async (_deps, { ctx }) => {
      ctx.type = "application/json";
      return JSON.stringify(await readHealth());
    },
  }),
  anonymousV1Route({
    method: "get",
    path: "/api-gateway/v1/feature-flags",
    summary: "Read public feature flags",
    description:
      "Public feature flags and deployment facts. The legacy userId argument is accepted but does not affect this static configuration.",
    query: featureFlagsQuery,
    responses: {
      200: json(
        "Feature flags",
        z.object({
          spendingReportSubscription: z.boolean(),
          emailDelivery: z.boolean().openapi({
            description:
              "Whether this deployment can send email. False on a server with no mail provider, where password-reset mail never arrives and the operator restores access.",
          }),
          selfHost: z.boolean().openapi({
            description:
              "Whether the operator runs this whole stack for their own users (`SELF_HOST`). False on the managed service.",
          }),
          appStorePurchase: z.boolean().optional().openapi({
            description:
              "Whether the iOS app may offer new App Store purchases. Off stops new purchases only: verified plans keep their access, and purchases are still confirmed and restored. Absent from servers older than this switch, which means off.",
          }),
          googlePlayPurchase: z.boolean().optional().openapi({
            description:
              "Whether the Android app may offer new Google Play purchases. Off stops new purchases only: verified plans keep their access, and purchases are still confirmed and restored. Absent from servers older than this switch, which means off.",
          }),
        }),
      ),
    },
    handler: () => readFeatureFlags(),
  }),
] as const;

export function setConfigurationRoutes(router: Router, deps: V1Deps): void {
  registerV1Routes(router, deps, CONFIGURATION_V1_ROUTES);
}
