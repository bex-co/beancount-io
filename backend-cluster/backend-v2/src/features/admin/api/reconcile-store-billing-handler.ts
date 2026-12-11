import bodyParser from "koa-bodyparser";
import Router from "@koa/router";
import { z } from "@/shared/zod-openapi-setup";
import { zodValidator } from "@/shared/koa-zod-validator";
import { registerRoute } from "@/server/rest/openapi-registry";
import type { IAdminService } from "../service/admin-service";
import { apiTokenRequired } from "./admin-api-middleware";
import { errorResponseSchema } from "./admin-error-schema";
import { storeBillingDetailShape } from "./get-user-detail-handler";

// Strict: the request names the account and nothing else. There is no field
// to state a plan, so support cannot grant one this way.
export const reconcileStoreBillingRequestSchema = z
  .object({
    email: z.string().email().openapi({
      description: "Email address of the user whose store purchases to re-read",
      example: "user@example.com",
    }),
  })
  .strict()
  .openapi("ReconcileStoreBillingRequest");

const count = (description: string) =>
  z.number().int().nonnegative().openapi({ description });

export const reconcileStoreBillingResponseSchema = z
  .object({
    ok: z.literal(true).openapi({ description: "Indicates request succeeded" }),
    reconciliation: z
      .object({
        confirmed: count("Purchases the store confirmed as stored"),
        corrected: count("Purchases rewritten to what the store said"),
        gone: count("Purchases the store no longer knows"),
        skipped: count("Purchases this server has no credentials to read"),
        failed: count("Purchases that could not be read; try again later"),
      })
      .openapi("StoreBillingReconciliationSummary"),
    ...storeBillingDetailShape,
  })
  .openapi("ReconcileStoreBillingResponse");

export function registerReconcileStoreBillingRoute(
  router: Router,
  adminService: IAdminService,
): void {
  router.post(
    "/api/admin/reconcile-store-billing",
    bodyParser(),
    apiTokenRequired,
    zodValidator(reconcileStoreBillingRequestSchema),
    async (ctx) => {
      const { email } = ctx.request.body as { email: string };
      const result = await adminService.reconcileStoreBilling(email);
      ctx.body = { ok: true, ...result };
    },
  );

  registerRoute({
    method: "post",
    path: "/api/admin/reconcile-store-billing",
    summary: "Re-read a user's App Store and Google Play purchases",
    description: `Re-reads each of the user's store purchases from the App Store or
Google Play, corrects any stored row the store contradicts, and acknowledges a Google
Play purchase still waiting for it (ADR 001 D12). Returns what the re-read found and
the user's store purchases and billing source as they then stand.

Only what a store verifies is written, so this can correct a plan a missed
notification left wrong but never grant one. Safe to repeat.

The endpoint will return an error if:
- The user with the provided email does not exist (404)`,
    tags: ["Admin API"],
    security: [{ adminToken: [] }],
    request: {
      body: {
        content: {
          "application/json": {
            schema: reconcileStoreBillingRequestSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: "The user's store purchases were re-read",
        content: {
          "application/json": {
            schema: reconcileStoreBillingResponseSchema,
          },
        },
      },
      400: {
        description: "Bad request - invalid input",
        content: {
          "application/json": {
            schema: errorResponseSchema,
          },
        },
      },
      401: {
        description: "Unauthorized - invalid or missing admin token",
        content: {
          "application/json": {
            schema: errorResponseSchema,
          },
        },
      },
      404: {
        description: "User not found",
        content: {
          "application/json": {
            schema: errorResponseSchema,
          },
        },
      },
    },
  });
}
