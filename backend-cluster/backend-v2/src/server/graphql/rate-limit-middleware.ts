import { HeaderMap, type ApolloServerPlugin } from "@apollo/server";
import { GraphQLError } from "graphql";
import type { MiddlewareFn } from "type-graphql";
import type { IContext } from "./context";
import {
  consumeIntrospection,
  enforceRateLimit,
  isPreviewRequest,
} from "@/server/api/rate-limit";
import { CATEGORY_HTTP_STATUS, RateLimitedError } from "@/shared/errors";
import { graphqlChargedOpId } from "./graphql-operation-id";
import { chargesIntrospection } from "./introspection-limits";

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

/**
 * The other half: documents no resolver sees. graphql-js answers `__schema`,
 * `__type` and `__typename` itself, so the middleware above never runs for
 * them. An operation {@link chargesIntrospection} picks out spends one unit
 * of the per-IP introspection family once it has validated, before it
 * executes. A refusal answers the whole request, so it is HTTP 429 with
 * `Retry-After`, in the same `RATE_LIMITED` shape a resolver's refusal has.
 */
export const introspectionRateLimitPlugin: ApolloServerPlugin = {
  async requestDidStart() {
    return {
      async didResolveOperation({ operation, document, contextValue }) {
        if (!operation || !chargesIntrospection(operation, document)) return;
        const { allowed, retryAfterSeconds } = await consumeIntrospection(
          (contextValue as IContext).clientIp,
        );
        if (allowed) return;
        const refusal = new RateLimitedError(retryAfterSeconds);
        throw new GraphQLError(refusal.message, {
          extensions: {
            code: refusal.category,
            ...refusal.metadata,
            http: {
              status: CATEGORY_HTTP_STATUS[refusal.category],
              headers: new HeaderMap([
                ["retry-after", String(retryAfterSeconds)],
              ]),
            },
          },
        });
      },
    };
  },
};
