import Router, { RouterContext } from "@koa/router";
import {
  consumeAnonymous,
  enforceRateLimit,
  isPreviewRequest,
  rateLimitChargesFor,
} from "@/server/api/rate-limit";
import { RateLimitedError } from "@/shared/errors";
import { identityFromState } from "./identity-middleware";
import { matchedOpId } from "@/server/api/rest-op-id";
import { clientAddress } from "@/server/client-address";

/** Charged to the sender's address whoever signed in: Plaid sends no bearer. */
const PLAID_WEBHOOK_OP_ID = "REST POST /api/plaid/webhook";

/**
 * The REST half of the rate limiter.
 *
 * Registered immediately after identity resolution and before the scope gate,
 * so a caller over budget is turned away before any authorization work — and,
 * more importantly, before a handler reads a body. The ADR is explicit about
 * that ordering: a limiter that engages after parsing has already spent the
 * resource it was meant to protect.
 *
 * A route with no resolvable op id (a wildcard mount) still gets charged, under
 * its anonymous family budget, so an unrecognised path is not a way around the
 * limiter.
 */
export function restRateLimitMiddleware(): Router.Middleware {
  return async (ctx: RouterContext, next: () => Promise<void>) => {
    const identity = identityFromState(ctx);
    const opId = matchedOpId(ctx);

    try {
      if (identity && opId && opId !== PLAID_WEBHOOK_OP_ID) {
        // A mount may say which ops this particular request spends, and how
        // many units of each — MCP's handshake moves to its own cheap bucket
        // rather than the session's budget (w2/014), and each message of a
        // JSON-RPC batch is a unit (w31-routine/477). The policy can redirect
        // and count the charge, never waive it, so every request still costs
        // something here. The first budget that cannot cover its units
        // refuses the whole request.
        const ip = clientIp(ctx);
        const preview = isRestPreviewRequest(opId, ctx);
        for (const charge of rateLimitChargesFor(opId, ctx.request.body)) {
          await enforceRateLimit({ ...charge, identity, ip, preview });
        }
      } else {
        const decision = await consumeAnonymous({
          path: ctx.path,
          ip: clientIp(ctx),
        });
        if (!decision.allowed) {
          ctx.set("Retry-After", String(decision.retryAfterSeconds));
          throw new RateLimitedError(decision.retryAfterSeconds);
        }
      }

      await next();
    } catch (err) {
      // The header belongs on the response whichever half refused, and only
      // this middleware knows the retry-after in Koa terms.
      if (err instanceof RateLimitedError) {
        const retryAfter = (err.metadata as { retryAfter?: number } | undefined)
          ?.retryAfter;
        if (retryAfter !== undefined) {
          ctx.set("Retry-After", String(retryAfter));
        }
      }
      throw err;
    }
  };
}

/**
 * The routes whose validation reads or refuses a preview flag in both their
 * query and their body: the v1 routes (w1/218, `undeclared-request-parts.test.ts`;
 * its one lenient body, token introspection, is admin-class and never earns a
 * preview). Only these can earn the preview bucket. A route that reads neither part, such
 * as the AI agent or a transport, would otherwise run its whole write on three
 * times the budget for one stray `dry_run` (w31-routine/442).
 */
const PREVIEW_FLAG_ROUTES = new Set<string>();

/** Mark a route whose validation reads or refuses `dry_run`/`dryRun` wherever it arrives. */
export function markPreviewFlagRoute(opId: string): void {
  PREVIEW_FLAG_ROUTES.add(opId);
}

/**
 * Whether a REST request asks for a preview, read in both places a v1 route
 * takes the flag (w31-routine/442): the body, as {@link isPreviewRequest}
 * reads it, or the query string, where the bank writes take it. Only the
 * literal `true`, the one value `booleanQuery` turns into true, counts; a
 * repeated key arrives as an array the route refuses. A route that takes the
 * flag in the other part refuses it, so a misplaced flag never commits.
 */
function isRestPreviewRequest(opId: string, ctx: RouterContext): boolean {
  if (!PREVIEW_FLAG_ROUTES.has(opId)) return false;
  const { dry_run: snake, dryRun: camel } = ctx.query;
  return (
    snake === "true" || camel === "true" || isPreviewRequest(ctx.request.body)
  );
}

/**
 * The caller's IP: the `X-Forwarded-For` entry the nearest trusted proxy
 * appended (`TRUSTED_PROXY_HOPS`, set on the Koa app), or the socket address
 * when nothing is trusted. A bucket key, never an authorization input.
 */
function clientIp(ctx: RouterContext): string {
  return clientAddress(ctx);
}
