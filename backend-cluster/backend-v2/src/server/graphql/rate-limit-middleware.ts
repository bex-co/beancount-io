import type { MiddlewareFn } from "type-graphql";
import type { IContext } from "./context";
import { enforceRateLimit, isPreviewRequest } from "@/server/api/rate-limit";
import { graphqlChargedOpId } from "./graphql-operation-id";

/**
 * The GraphQL half of the rate limiter.
 *
 * Per root field, like the scope gate beside it, which is also the right
 * accounting unit: a batched document asking for five root fields is five
 * operations, and charging it once would make batching a way to buy a discount
 * on the budget.
 *
 * Nesting is no discount either (w31-routine/475). A nested field resolver
 * that does a root query's work is charged as that root twin on every
 * resolution, so thirty aliases of `Ledger.options`, or `options` on thirty
 * listed ledgers, spend thirty units of the bucket REST and MCP spend for the
 * same read. Plain object fields cost nothing.
 *
 * The refusal is a thrown `RateLimitedError`; `format-error.ts` renders it with
 * `extensions.code = RATE_LIMITED` and the `retryAfter` metadata, which is this
 * surface's dialect of REST's `Retry-After` header.
 */
export function graphqlRateLimitMiddleware(): MiddlewareFn<IContext> {
  return async ({ args, context, info }, next) => {
    const opId = graphqlChargedOpId(info);
    if (!opId) return next();

    await enforceRateLimit({
      opId,
      identity: context.identity,
      ip: context.clientIp,
      // The four entry-source edits take the flag inside `input`, every other
      // field as a root argument (w31-routine/442). The schema admits it
      // nowhere else, as `preview-rate-bucket.test.ts` checks.
      preview: isPreviewRequest(args) || isPreviewRequest(args.input),
    });
    return next();
  };
}
